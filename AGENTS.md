# BloodGame — Agent Guide (Loop v3.0)

## Architecture: Blood Brain + Dumb Three.js Projector + P2P Listen-Server + Reference-Anchored Stylized PBR

- **Top-1% Visual Bar (`docs/references/`):**
  - User-approved target renders: [ref-01-hero-3quarter.jpg](docs/references/ref-01-hero-3quarter.jpg), [ref-02-chase-action.jpg](docs/references/ref-02-chase-action.jpg), [ref-03-street-overview.jpg](docs/references/ref-03-street-overview.jpg).
  - Every visual change, turntable, and Critic verdict is graded strictly **side-by-side** against these 3 renders.
- **`assets/` (Reproducible CC0 Manifest + HDRIs + PBR Sets + Blender 5.3 Normalization):**
  - **Zero blind `bmesh` hero sculpting:** Hero vehicles, characters, and organic foliage MUST come from artist-made CC0/open 3D models — never stacked Python cubes/cylinders.
  - External HDRIs, PBR texture sets (`Diffuse`, `nor_gl`, `arm`), and CC0 models are declared in [assets/manifest.json](assets/manifest.json) and fetched reproducibly with [assets/scripts/fetch_cc0_assets.mjs](assets/scripts/fetch_cc0_assets.mjs) (MD5 check + local cache + auto-generated [assets/ATTRIBUTION.md](assets/ATTRIBUTION.md)).
  - Hard geometry, schema, triangle, and ground-contact budgets live in [assets/asset-budgets.json](assets/asset-budgets.json) and are enforced by [web/tests/verify-assets.mjs](web/tests/verify-assets.mjs) **and** the standalone **HDRI Studio Turntable Gate** ([web/tests/verify-turntable.mjs](web/tests/verify-turntable.mjs)).
- **`sim/` (Blood -> `wasm32-unknown-unknown`)** is the single source of truth:
  - World state (up to `MAX_PLAYERS = 8`), fixed-timestep physics, collisions, chase camera, snapshot serialization/stale-packet rejection, audio/FX event emission, and scene instance emission live in [sim/sim.blood](sim/sim.blood).
  - Hot multiplayer ticks + snapshot write/apply enforce `@budget(max_heap_allocs: 0)` in [sim/sim_tests.blood](sim/sim_tests.blood).
- **`web/` (TypeScript + Three.js + WebRTC + Web Audio)** is a pure, dumb projector and transport layer:
  - Reads flat `Float32Array` buffers straight from WASM linear memory ([web/src/wasm.ts](web/src/wasm.ts)).
  - Copies matrices and colors into pre-allocated `THREE.InstancedMesh` pools ([web/src/main.ts](web/src/main.ts)). Do **not** add gameplay logic or physics in TypeScript.
  - Shared renderer helpers (`chainOnBeforeCompile`, tiered `CSM` + `N8AOPostPass` + `LUT3D` + `SMAA` composer) live in `web/src/renderer-core.ts`; startup-baked procedural noise/smoke/glint atlas (`< 1.5 MB` VRAM) lives in `web/src/vfx-atlas.ts`.
  - Standalone HDRI Studio Turntable viewer lives at [web/turntable.html](web/turntable.html) / [web/src/turntable.ts](web/src/turntable.ts).
  - Fast ~8s look-dev capture runs via `npm --prefix web run lookdev` ([web/tests/capture-lookdev.mjs](web/tests/capture-lookdev.mjs)) -> `web/test-artifacts/lookdev/*.png` (incl. `aov-contact-sheet.png`, `05-calibration.png`, `metrics.json`).
  - [web/src/net.ts](web/src/net.ts) runs a Host-authoritative **WebRTC DataChannel** star topology (`state` unreliable/unordered + `control` reliable) with pluggable `http` (SSE/POST) or `broadcast` signaling and Blob Web Worker ticking.
- **Deterministic Debug Harness (`window.__GAME_DEBUG__` & `window.__TURNTABLE__`)** drives automated turntable, solo, 2-tab P2P, and feature-scenario browser verification.

## Core Quality Contracts & Project Skills

Read the relevant contract **before** designing, building, or reviewing any feature:

- **Top-1% Visual References:** [docs/references/](docs/references/)
- **Art Direction ("Vice Coast Golden Hour" Stylized PBR):** [docs/ART_BIBLE.md](docs/ART_BIBLE.md)
- **Shader & Post-Processing Cookbook (Loop v3.0):** [docs/SHADER_COOKBOOK.md](docs/SHADER_COOKBOOK.md)
- **WebGL2 / Three.js 60 FPS Budgets & `low`/`medium`/`high` Presets:** [docs/PERFORMANCE_BUDGETS.md](docs/PERFORMANCE_BUDGETS.md) & [web/tests/perf-budgets.json](web/tests/perf-budgets.json)
- **Living World Depth & Zero Fake Buildings (`docs/LIVING_WORLD.md`):** Quality over quantity — zero static playable props, **zero fake unenterable buildings ever**, unique NPC models/identities, shared deterministic Blood primitives (`WorldClock`, `Interactable`, `Destructible + Repairable`, `EntityIdentity`), hybrid P2P sync, and mandatory state-transition proof in filmstrips.
- **Feature Definition of Done (8 Pillars incl. Living World Depth, Juice & Web Audio SFX):** [docs/QUALITY_BAR.md](docs/QUALITY_BAR.md)
- **Independent Fresh-Context TRIPLE-Critic Rubric (Visual + Gameplay/Arch + Living World):** [docs/CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md)
- **Feature Spec Template:** [docs/features/_TEMPLATE.md](docs/features/_TEMPLATE.md)
- **Feature Delivery Skill (5-Stage Loop v3.0):** [.agents/skills/bloodgame-feature-loop/SKILL.md](.agents/skills/bloodgame-feature-loop/SKILL.md)
- **4-Layer Sequential LookDev Skill:** [.agents/skills/bloodgame-lookdev/SKILL.md](.agents/skills/bloodgame-lookdev/SKILL.md)
- **CC0 / HDRI / PBR Asset Pipeline Skill:** [.agents/skills/bloodgame-art-asset/SKILL.md](.agents/skills/bloodgame-art-asset/SKILL.md)

## Tiered Graphics Budgets (`web/tests/perf-budgets.json`)

| Preset | Draw Calls | Triangles | Texture VRAM | DPR Cap | Shadows | Post-Processing |
| --- | --- | --- | --- | --- | --- | --- |
| `low` | `<= 80` | `<= 150,000` | `< 256 MB` | `1.0` | OFF (contact/blob) | OFF (raw ACES) |
| `medium` (default) | `<= 120` | `<= 350,000` | `< 384 MB` | `1.5` | `2×1024` `CSM` `PCFShadowMap` | `N8AO` (`halfRes`) + `Bloom` + `ToneMapping` + `LUT3D` + `SMAA` |
| `high` | `<= 150` | `<= 750,000` | `< 512 MB` | `2.0` | `3×2048` `CSM` `PCFSoftShadowMap` | `HalfFloat` + `N8AO` (`halfRes`) + `Bloom` + `Vignette` + `ToneMapping` + `LUT3D` + `SMAA` |

Universal invariants: `sim.wasm < 512 KiB`, hot loop `0` heap allocs, per-asset sanity cap `<= 8 MB` (no hard `15 MB` total game download cap — scale via culling/streaming), P2P error `< 0.75 m` / `< 0.08 rad`, `0` console/WebGL/request/glTF errors.

## Wire ABI (right-handed Y-up, 1 unit = 1m)

- **Instance (`INSTANCE_STRIDE = 12`):** `[mesh_kind, px, py, pz, yaw, sx, sy, sz, r, g, b, flags]`
  - `mesh_kind`: `0.0` = unit Box, `1.0` = unit Cylinder (wheel, axle along local X), `2.0` = instanced `sports_car.glb` (forward `-Z`, tires flush at `y = 0.0`)
  - `flags`: bit `1` = emissive, bit `2` = shiny
- **Telemetry (`TELEMETRY_FLOATS = 12`):** `[cam_x, cam_y, cam_z, target_x, target_y, target_z, car_x, car_y, car_z, car_yaw, car_speed, tick]`
- **Snapshot (`SNAPSHOT_FLOATS = 52`, `208` bytes):** `[1337.0, tick, active_mask, 8.0, ...(8 x [active, x, y, z, yaw, speed])]`
- **Inputs:** bit `1` = throttle (`W`), `2` = brake/reverse (`S`), `4` = steer left (`A`), `8` = steer right (`D`).

## Single Verification Command (13 Steps)

```powershell
pwsh -File verify.ps1
```

Fail-fast pipeline:
1. Fetch/verify CC0 HDRIs, PBR textures & models from `assets/manifest.json` (`node assets/scripts/fetch_cc0_assets.mjs`)
2. Headless Blender build: `assets/scripts/build_all_assets.py` (modular `build_vehicle.py`, `build_foliage_coast.py`, `build_street_props.py`; supports `--only <file.glb,...>`) -> `web/public/assets/*.glb`
3. glTF asset gate: `node tests/verify-assets.mjs` (supports `--asset <file.glb,...>`; Khronos `gltf-validator` + bounds/triangles/COLOR_0 budgets)
4. Dead-Resource & Shader Gate: `node tests/verify-resources.mjs` (zero orphaned assets, zero dead shader uniforms)
5. `blood check` in `sim/`
6. `blood lint` in `sim/`
7. `blood test` in `sim/`
8. `blood build sim.root --target wasm32-unknown-unknown --emit cdylib -o web/public/sim.wasm` (`< 512 KiB`)
9. `npm run typecheck` + `npm run build` in `web/` (app + `turntable.html`)
10. HDRI Studio Turntable gate: `node tests/verify-turntable.mjs` (supports `--asset <file.glb,...>`; 4-angle HDRI contact sheet per `.glb`)
11. Solo visual & telemetry verification: `node tests/verify-visual.mjs`
12. 2-tab P2P WebRTC E2E verification: `node tests/verify-p2p.mjs`
13. Feature scenarios & 6-frame filmstrips: `node tests/verify-scenarios.mjs`

## Clean-Slate Benchmark Workflow

Start every disposable Loop v3.0 experiment cleanly from the permanent baseline tag (`loop-v3.0-core`):

```powershell
pwsh -File scripts/new-loop-experiment.ps1 -Name vice-coast-slice
```

Keep loop improvements (`docs/`, `.agents/skills/`, `verify.ps1`, `web/tests/`) on `main`; discard or reset disposable game testbeds freely on `exp/*` branches. Promote baselines only after Dual-Critic approval:

```powershell
npm --prefix web run baseline:update
```

## Mandatory Multi-Subagent Visual-First Feature Loop (v3.0) & Zero Self-Grading Rule

Every feature or visual upgrade **must** run through [.agents/skills/bloodgame-feature-loop/SKILL.md](.agents/skills/bloodgame-feature-loop/SKILL.md) (+ [.agents/skills/bloodgame-lookdev/SKILL.md](.agents/skills/bloodgame-lookdev/SKILL.md) & [docs/SHADER_COOKBOOK.md](docs/SHADER_COOKBOOK.md)):
1. **Spec + Living World Matrix** (`docs/features/<NN>-<slug>.md`; decompose multi-system features into deep vertical sub-slices)
1.5. **Parallel Asset Specialists & Hard Turntable Critic** (disjoint modular `build_*.py` specialists iterating `--only` / `--asset` -> full `verify-assets.mjs` + `verify-turntable.mjs` -> fresh-context Turntable Critic requires `>= 8.0/10` per asset *before* Stage 2!)
2. **Split Specialist Build** (Wave A: `Blood Sim & P2P Engineer` -> Wave B: parallel `Lighting/Environment Specialist` & `VFX/Shader Specialist` iterating fast via 4-layer `npm --prefix web run lookdev` -> `aov-contact-sheet.png` & `05-calibration.png` -> State-Transition Scenario w/ `assertDeltaGreater` + 6-frame filmstrip)
3. **Technical Gate** (`pwsh -File verify.ps1` exits `0` across all 13 steps incl. `verify-resources.mjs`)
4. **Independent Fresh-Context TRIPLE Critics** ([docs/CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md)) — **NEVER self-grade.** Parallel subagents: (1) Visual Director Critic (reads ALL 3 `docs/references/*.jpg` **first** + `aov-contact-sheet.png`, `05-calibration.png`, `metrics.json`, turntables & gameplay PNGs), (2) Gameplay & Architecture Critic (verifies `verify-resources.mjs`, `CSM`/`N8AO`/`LUT3D` presets & safe `chainOnBeforeCompile`), (3) Living World & Interactivity Critic. Pass gate: ALL 3 return `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`.
5. **Anti-Regression Polish Loop (max 3 rounds)** — route cited defects to owning specialist, run `verify-resources.mjs` + `typecheck` + `lookdev` before handing back, re-run `verify.ps1`, re-invoke 3 brand-new fresh Critics. Escalate after 3 failed rounds.

## Rules for Agents & Loops

- **Never weaken the bar:** Do not delete/skip tests, raise draw-call/WASM/alloc/triangle/divergence budgets, add `@ts-ignore`, lower Critic standards, or silence lints/type errors to turn `verify.ps1` green.
- **Visual artifacts (`web/test-artifacts/`):**
  - LookDev: `lookdev/aov-contact-sheet.png`, `lookdev/05-calibration.png`, `lookdev/metrics.json`
  - Turntables: `turntables/<asset>.png`
  - Solo: `01-start-chase.png`, `02-after-chase.png`, `03-after-side-wheel.png`, `04-after-overview.png` (+ `05-after-chase-compare.png`)
  - P2P: `p2p-01-host-start.png`, `p2p-02-client-start.png`, `p2p-03-host-after.png`, `p2p-04-client-after.png`, `p2p-05-host-overview.png`
  - Scenarios: `scenarios/<name>/01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (+ `05-baseline-compare.png`)
