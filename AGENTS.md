# BloodGame — Agent Guide (Loop v3.5 — Feature-Agnostic Studio Pipeline)

## Architecture: Agent-First Vertical Slices + Blood Brain + Dumb Three.js Projector + P2P Listen-Server

- **Read First Before Editing:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (3-layer topology, Reusable Primitives Catalog, 1-page New Slice Blueprint) and [docs/CODEBASE_MAP.json](docs/CODEBASE_MAP.json) (deterministic structural map of Blood, TS, Python, ownership tags, and ABI).
- **Top-1% Visual Bar (`docs/references/`):** [ref-01-hero-3quarter.jpg](docs/references/ref-01-hero-3quarter.jpg), [ref-02-chase-action.jpg](docs/references/ref-02-chase-action.jpg), [ref-03-street-overview.jpg](docs/references/ref-03-street-overview.jpg). Every visual change, turntable, and Visual Critic verdict is graded strictly **side-by-side** against these 3 renders.
- **`sim/` (Blood workspace `["core", "game"]` -> `wasm32-unknown-unknown`):**
  - `sim/core/` (`namespace sim.core`, `deps: []`, `caps: []`): Tier 1 Protocol ABI ([sim/core/abi.blood](sim/core/abi.blood)) + reusable deterministic primitives (`math`, `clock`, `collision`, `destructible`, `interactable`, `identity`, `cursor`) + `*_tests.blood`.
  - `sim/game/`: Tier 2 World ABI ([sim/game/world/abi.blood](sim/game/world/abi.blood)), world composition root ([sim/game/world/world.blood](sim/game/world/world.blood), plus `camera`/`emit`/`snapshot`/`world_tests`), isolated slices (`sim/game/slices/vehicle/`), and thin WASM C ABI facade ([sim/game/ffi/wasm_exports.blood](sim/game/ffi/wasm_exports.blood), `entry: "sim.root"`).
  - Hot ticks + snapshot write/apply enforce `@budget(max_heap_allocs: 0)`.
- **`web/` (TypeScript + Three.js + WebRTC + Web Audio):** pure dumb projector & transport layer.
  - `web/src/engine/`: Tier 1 ABI ([web/src/engine/abi.ts](web/src/engine/abi.ts)), `wasm.ts`, `pool.ts`, `shader-utils.ts`, `renderer-core.ts`, `sky.ts`, `materials.ts`, `vfx-atlas.ts`, `net.ts`, `audio-synth.ts`, `canvas-stats.ts`, `slice.ts` (zero imports from `slices/` or `app/`).
  - `web/src/slices/`: Tier 2 ABI ([web/src/slices/world-abi.ts](web/src/slices/world-abi.ts)) + isolated vertical slices (`web/src/slices/sandbox/{environment,vehicle,vfx,audio}.ts`).
  - `web/src/app/`: `hud.ts`, `debug-api.ts`, and thin composition root [web/src/app/bootstrap.ts](web/src/app/bootstrap.ts).
  - HTML entrypoints: [web/src/main.ts](web/src/main.ts) (`index.html`) and [web/src/turntable.ts](web/src/turntable.ts) (`turntable.html`).
  - Fast ~8s look-dev capture: `npm --prefix web run lookdev` ([web/tests/capture-lookdev.mjs](web/tests/capture-lookdev.mjs)) -> `web/test-artifacts/lookdev/*.png`.
- **`assets/` (Reproducible CC0 Manifest + HDRIs + PBR Sets + Modular Blender 5.3 Slices):**
  - Zero blind `bmesh` hero sculpting — hero vehicles, characters, and organic foliage come from artist-made CC0/open 3D models declared in [assets/manifest.json](assets/manifest.json) and fetched via [assets/scripts/fetch_cc0_assets.mjs](assets/scripts/fetch_cc0_assets.mjs).
  - Reusable Blender helpers live in `assets/scripts/lib/{blender_utils,pbr_materials}.py`; asset slices live in `assets/scripts/slices/<name>/` (e.g. `slices/vehicle/sports_car.py`); thin `--only` orchestrator lives in [assets/scripts/build_all_assets.py](assets/scripts/build_all_assets.py).
  - Budgets live in [assets/asset-budgets.json](assets/asset-budgets.json) and are enforced by [web/tests/verify-assets.mjs](web/tests/verify-assets.mjs) + [web/tests/verify-turntable.mjs](web/tests/verify-turntable.mjs).
- **Deterministic Debug Harness (`window.__GAME_DEBUG__` & `window.__TURNTABLE__`)** drives automated turntable, solo, 2-tab P2P, and feature-scenario browser verification using shared helpers in `web/tests/lib/{harness,image-tools}.mjs`.

## Core Quality Contracts & Project Skills

Read the relevant contract **before** designing, building, or reviewing any feature:
- **Agent-First Architecture & Reusable Primitives:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) & [docs/CODEBASE_MAP.json](docs/CODEBASE_MAP.json)
- **Recursive Multi-Agent Tree (Loop v3.5):** [docs/RECURSIVE_AGENTS.md](docs/RECURSIVE_AGENTS.md)
- **Top-1% Visual References:** [docs/references/](docs/references/)
- **Art Direction:** [docs/ART_BIBLE.md](docs/ART_BIBLE.md)
- **Shader & Post-Processing Cookbook:** [docs/SHADER_COOKBOOK.md](docs/SHADER_COOKBOOK.md)
- **WebGL2 / Three.js 60 FPS Budgets:** [docs/PERFORMANCE_BUDGETS.md](docs/PERFORMANCE_BUDGETS.md) & [web/tests/perf-budgets.json](web/tests/perf-budgets.json)
- **Architecture SLOC/CC Budgets:** [web/tests/arch-budgets.json](web/tests/arch-budgets.json)
- **Living World Depth & Zero Fake Buildings:** [docs/LIVING_WORLD.md](docs/LIVING_WORLD.md)
- **Feature Definition of Done (8 Pillars):** [docs/QUALITY_BAR.md](docs/QUALITY_BAR.md)
- **Independent Fresh-Context QUAD-Critic Rubric:** [docs/CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md)
- **Feature Spec Template:** [docs/features/_TEMPLATE.md](docs/features/_TEMPLATE.md)
- **Skills:**
  - Architecture & Slice Workflow: [.agents/skills/bloodgame-architecture/SKILL.md](.agents/skills/bloodgame-architecture/SKILL.md)
  - 5-Stage Feature Loop (v3.5): [.agents/skills/bloodgame-feature-loop/SKILL.md](.agents/skills/bloodgame-feature-loop/SKILL.md)
  - 4-Layer Sequential LookDev: [.agents/skills/bloodgame-lookdev/SKILL.md](.agents/skills/bloodgame-lookdev/SKILL.md)
  - CC0 / HDRI / PBR Asset Pipeline: [.agents/skills/bloodgame-art-asset/SKILL.md](.agents/skills/bloodgame-art-asset/SKILL.md)

## Tiered Graphics Budgets (`web/tests/perf-budgets.json`)

| Preset | Draw Calls | Triangles | Texture VRAM | DPR Cap | Shadows | Post-Processing |
| --- | --- | --- | --- | --- | --- | --- |
| `low` | `<= 80` | `<= 150,000` | `< 256 MB` | `1.0` | OFF (contact/blob) | OFF (raw ACES) |
| `medium` (default) | `<= 120` | `<= 350,000` | `< 384 MB` | `1.5` | `2×1024` `CSM` `PCFShadowMap` | `N8AO` (`halfRes`) + `Bloom` + `ToneMapping` + `LUT3D` + `SMAA` |
| `high` | `<= 150` | `<= 750,000` | `< 512 MB` | `2.0` | `3×2048` `CSM` `PCFSoftShadowMap` | `HalfFloat` + `N8AO` (`halfRes`) + `Bloom` + `Vignette` + `ToneMapping` + `LUT3D` + `SMAA` |

Universal invariants: `sim.wasm < 512 KiB`, hot loop `0` heap allocs, per-asset sanity cap `<= 8 MB`, P2P error `< 0.75 m` / `< 0.08 rad`, `0` console/WebGL/request/glTF errors, SLOC `<= 450` prod / `<= 300` roots / `<= 800` tests, Blood non-test fn `cc <= 30` / `exprs <= 1000`.

## Two-Tier Wire ABI (right-handed Y-up, 1 unit = 1m)

- **Tier 1 Protocol (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`):** `INSTANCE_STRIDE = 14` (`[mesh_kind, px, py, pz, yaw, pitch, roll, sx, sy, sz, r, g, b, flags]`), `MAX_PLAYERS = 8`, `PLAYER_TELEMETRY_FLOATS = 6`, `SNAPSHOT_HEADER_FLOATS = 4`, `SNAPSHOT_PLAYER_FLOATS = 10`, `FLAG_*` (`0..3` engine, `4..7` slice-local), `INPUT_*` (`0..3` driving, `4..7` actions).
- **Tier 2 World (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):** `TELEMETRY_FLOATS = 24`, `SNAPSHOT_MAGIC = 1341.0`, `SNAPSHOT_CLOCK_OFFSET = 84`, `SNAPSHOT_FX_OFFSET = 86`, `SNAPSHOT_FLOATS = 92` (`368` bytes), `MAX_INSTANCES = 292`, `MESH_*`.

## Single Verification Command (14 Steps)

```powershell
pwsh -File verify.ps1
```

Fail-fast pipeline:
1. **Architecture, ABI & Codebase Map gate + self-test** (`node web/tests/verify-architecture.mjs` + `node web/tests/test-verify-architecture.mjs`)
2. Fetch/verify CC0 HDRIs, PBR textures & models (`node assets/scripts/fetch_cc0_assets.mjs`)
3. Headless Blender build (`assets/scripts/build_all_assets.py`; supports `--only <file.glb,...>`) -> `web/public/assets/*.glb`
4. glTF asset gate (`node tests/verify-assets.mjs`; supports `--asset <file.glb,...>`)
5. Dead-Resource & Shader Safety Gate (`node tests/verify-resources.mjs` + `node tests/test-verify-resources.mjs` — `inverted-smoothstep`, `driver-unsafe-cell-hash`, `unsafe-glsl-pow`, `csm-chain-order`, `nondeterministic-slice-clock`)
6. `blood check` in `sim/`
7. `blood lint` + `blood lint --dead --entry=sim.root sim` in `sim/`
8. `blood test` in `sim/`
9. `blood build sim.root --target wasm32-unknown-unknown --emit cdylib -o web/public/sim.wasm` (`< 512 KiB`)
10. `npm run typecheck` + `npm run build` in `web/` (app + `turntable.html`)
11. HDRI Studio Turntable gate (`node tests/verify-turntable.mjs`; supports `--asset <file.glb,...>`)
12. Solo visual & telemetry verification (`node tests/verify-visual.mjs`)
13. 2-tab P2P WebRTC E2E verification (`node tests/verify-p2p.mjs`)
14. Feature scenarios & 6-frame filmstrips (`node tests/verify-scenarios.mjs`)

Fast architecture commands: `npm --prefix web run map`, `npm --prefix web run verify:arch`, `npm --prefix web run test:arch`.

## Clean-Slate Benchmark Workflow

```powershell
pwsh -File scripts/new-loop-experiment.ps1 -Name vice-coast-slice
```

Defaults to `loop-v3.5-core`. Promote baselines only after Quad-Critic approval: `npm --prefix web run baseline:update`.

## Mandatory Recursive Multi-Agent Quad-Critic Feature Loop (v3.5) & Zero Self-Grading Rule

Every feature (vehicles, characters/NPCs, weapons/combat, enterable interiors, interactive props/env, HUD/menus/audio, P2P modes) **must** run through [.agents/skills/bloodgame-feature-loop/SKILL.md](.agents/skills/bloodgame-feature-loop/SKILL.md) and the **Feature Classification & Stage Applicability Matrix** in [docs/RECURSIVE_AGENTS.md](docs/RECURSIVE_AGENTS.md) §1.1 (`D0 -> D1 -> D2 -> D3`, max depth 3; **Never-Fill-Context Rule:** fan out whenever owning `>= 2` independent assets, `>= 2` slices/files, or `> ~200` SLOC; compact `<= 25`-line handoffs; root lock on composition roots; fresh-context `research` Critics stay flat under `D0`):
1. **Spec + Feature Classification + Reuse-First Audit + Living World Matrix** (`docs/features/<NN>-<slug>.md`, reading `docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json` first)
1.2. **Stage 1.2 — Visual & Spatial Blueprint** *(when visual/spatial/HUD changes)* (lock 3-Shot Matrix incl. distinct Action/Interaction/Chase Shot 2, Hero Subject Illumination check, Exterior Horizon / Interior Backdrop closure, Collider-to-GLB 1:1 anchor table incl. `>= 0.45m` navigable clearance, and draw-call budget)
1.5. **Recursive Asset Domain Leads & Hard Flat 6-Tile Turntable Critic** *(skip only if zero `.glb` assets added/changed)* (`D1` domain leads -> `D2/D3` single-asset `assets/scripts/slices/<name>/` leaves -> flat `D0` Critic grading **6-tile** turntables configured via `asset-budgets.json` `turntable.{closeup,tintMesh,tint}` `>= 8.0/10` per asset *before* Stage 2)
2. **Recursive Split Specialist Build** (Wave A: Blood Sim & P2P -> Wave B: applicable subset of the **5 generic Visual Craft domains**, never editing composition roots concurrently -> single `D0` integrator wiring -> `npm --prefix web run map` -> Scenario w/ `assertDeltaGreater` & `assertInFrame(...)`)
2.2. **Stage 2.2 — Mandatory Dual Visual Pre-Critics** *(when visual/spatial/HUD changes)* (2 independent fresh-context Visual Critics inspect `ref-triptych-compare.png`, lookdev AOVs, and `metrics.json` `heroLighting` via `getLookDevSubject?.()` before Stage 2.5/3 lock)
2.5. **Stage 2.5 — Pre-Gate Scenario Framing & Polish Pass** (verify `assertInFrame(...)` framing checks, Collider-to-GLB parity, and shader hygiene prior to full 14-step gate)
3. **Technical Gate** (`pwsh -File verify.ps1` exits `0` across all 14 steps)
4. **Independent Fresh-Context QUAD Critics** ([docs/CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md)) — **NEVER self-grade.** Parallel subagents: (1) Visual Director (incl. `ref-triptych-compare.png`), (2) Gameplay, P2P & Performance, (3) Living World & Interactivity, (4) Architecture & Reuse (text-only). ALL 4 must return `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`.
5. **Anti-Regression Polish Loop (max 3 rounds)** — route defects to owning specialist; re-verify & re-invoke 4 brand-new fresh Critics; escalate after 3 failed rounds.

## Rules for Agents & Loops

- **Never weaken the bar:** Do not delete/skip tests, raise SLOC/CC/draw-call/WASM/alloc/triangle/divergence budgets, add `@ts-ignore`, lower Critic standards, hand-edit `docs/CODEBASE_MAP.json`, or silence lints/type errors to turn `verify.ps1` green.
- **Visual & Arch artifacts (`web/test-artifacts/`):** `arch-report.json`, `lookdev/{aov-contact-sheet.png, 05-calibration.png, metrics.json}`, `turntables/<asset>.png` (6-tile Dual-Lighting + Close-Up), solo `01..04.png`, P2P `p2p-01..05.png`, scenarios `scenarios/<name>/{01-hero-3quarter.png, 02-closeup-detail.png, 03-overview.png, 04-filmstrip.png, ref-triptych-compare.png}`.
