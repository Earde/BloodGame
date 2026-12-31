# BloodGame — Agent Guide (Loop v5.5 — 6-Stage Feature Factory)

Browser 3D P2P GTA-style game: **Blood** deterministic sim (`sim/` -> `wasm32-unknown-unknown`) + dumb **Three.js** projector/WebRTC/Web Audio (`web/`) + headless **Blender 5.3** CC0 asset pipeline (`assets/`).

## Orientation & Repo Layout
- **Read first before editing:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (§2 is the SSOT Reusable Primitives Catalog) and [docs/CODEBASE_MAP.json](docs/CODEBASE_MAP.json) (generated structural map — never hand-edit).
- **Two-Tier Visual Bar (both `>= 8.0/10`):**
  1. Global Craft/Lighting/Material Bar: [ref-01](docs/references/ref-01-hero-3quarter.jpg), [ref-02](docs/references/ref-02-chase-action.jpg), [ref-03](docs/references/ref-03-street-overview.jpg).
  2. Feature Composition/Archetype Bar: `docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg`.
- **`sim/`** (`core` `deps:[]/caps:[]`, `game` slices + `world` composition root + `ffi/wasm_exports.blood`): hot ticks & snapshot R/W enforce `@budget(max_heap_allocs: 0)`.
- **`web/`** (`engine/` zero slice/app imports, `slices/` isolated, `app/` `hud.ts`/`debug-api.ts`/`bootstrap.ts`, entrypoints `main.ts` & `turntable.ts`).
- **`assets/`** (`manifest.json`, `material-palette.json`, `asset-budgets.json`, `scripts/lib/`, `scripts/slices/<name>/`, thin `--only` `scripts/build_all_assets.py`). Zero blind `bmesh` hero sculpting.

## Two-Tier Wire ABI (right-handed Y-up, 1 unit = 1m)
- **Tier 1 Protocol** ([sim/core/abi.blood](sim/core/abi.blood) ↔ [web/src/engine/abi.ts](web/src/engine/abi.ts)): `INSTANCE_STRIDE = 14`, `MAX_PLAYERS = 8`, `PLAYER_TELEMETRY_FLOATS = 6`, `SNAPSHOT_HEADER_FLOATS = 4`, `SNAPSHOT_PLAYER_FLOATS = 10`, `FLAG_*` (`0..3` engine, `4..7` slice), `INPUT_*` (`0..3` driving, `4..7` actions).
- **Tier 2 World** ([sim/game/world/abi.blood](sim/game/world/abi.blood) ↔ [web/src/slices/world-abi.ts](web/src/slices/world-abi.ts)): `TELEMETRY_FLOATS = 86` (`BASE_TELEMETRY_FLOATS`), `SNAPSHOT_MAGIC = 1348.0`, `SNAPSHOT_CLOCK_OFFSET = 84`, `SNAPSHOT_FX_OFFSET = 86`, `SNAPSHOT_CHAR_OFFSET = 92`, `SNAPSHOT_CHAR_SFX_OFFSET = 172`, `SNAPSHOT_INV_OFFSET = 180`, `SNAPSHOT_WORLD_INT_OFFSET = 228`, `SNAPSHOT_BOULEVARD_OFFSET = 244`, `SNAPSHOT_FUEL_OFFSET = 340`, `SNAPSHOT_SKYLINE_OFFSET = 368`, `SNAPSHOT_TRAFFIC_OFFSET = 384`, `SNAPSHOT_FLOATS = 456`, `MAX_INSTANCES = 2048`, `MESH_DECO_HOTEL = 52 .. MESH_VCPD_CRUISER = 64`.

## Commands
- **Full 14-step gate:** `pwsh -File verify.ps1` (arch/ABI/map, CC0 fetch, Blender, glTF + ARM occlusion, dead-resource/GLSL safety, Blood check/lint/dead/test/WASM, typecheck/build, 8-tile turntable, solo, P2P, scenarios).
- **Fast dev:** `npm --prefix web run lookdev` (~8s -> `web/test-artifacts/lookdev/`), `npm --prefix web run map`, `npm --prefix web run verify:arch`, `npm --prefix web run test:arch`.
- **Clean-slate experiment:** `pwsh -File scripts/new-loop-experiment.ps1 -Name <slug>` (defaults to `loop-v5.1.1-core`). Promote baselines only after Quad-Critic approval: `npm --prefix web run baseline:update`.

## 6-Stage Feature Loop (v5.5) — Never Self-Grade
Follow [bloodgame-feature-loop](.agents/skills/bloodgame-feature-loop/SKILL.md) and [docs/RECURSIVE_AGENTS.md](docs/RECURSIVE_AGENTS.md) (`D0 -> D1 -> D2 -> D3`, max depth 3, disjoint `OWNED_PATHS`, locked composition roots, `<= 25`-line handoffs, flat `research` Critics):
1. **Stage 1 — Spec, Blueprint & CC0 Scout:** Spec (`docs/features/<NN>-<slug>.md` from [_TEMPLATE.md](docs/features/_TEMPLATE.md)), Concept Keyframes (`refs/`), `assets/material-palette.json` slice, Vista Closure & Collider-to-GLB table, `search_cc0_assets.mjs` sourcing table.
2. **Stage 2 — Assets & 8-Tile Turntable Gate** *(skip if no `.glb`)*: Fetch CC0 -> single-asset Blender leaves (`--only`, `verify-assets --asset` w/ hard ARM occlusion, 8-tile `verify-turntable --asset` + up to 2 self-refinements) -> flat `D0` Turntable Critic **`>= 8.0/10`**.
3. **Stage 3 — Two-Phase Locked Build (`3A -> 3B`), Scenarios & Full-Evidence Pre-Critic:** `3A` Blood Sim (incl. automated Boulevard↔Feature spatial clearance test in `sim/game/world/spatial_tests.blood`) + Atmosphere/Lighting/Calibration/Clay Lock (freeze lighting/exposure/LUT; `lowTwoCar`/`mediumTwoCar` + 8-corner `assertBoxInFrame`; **mandatory `LOD1` budget-reclamation** via `export_lod1_glb` whenever `lowTwoCar` tris exceed **`85%`** of `presets.low.maxTriangles`). `3B` Parallel craft leads against frozen baseline -> `D0` root wiring + `map` + `lookdev` -> Scenario & two-phase P2P test (`read_file` every PNG) -> **1 unified flat full-evidence LookDev Pre-Critic `>= 8.0/10`** + hard-passing `metrics.json` (checks lookdev + scenario filmstrips, zero head occlusion/clipped signage/cel-outline AO/donut smoke, AgX red LED bloom).
4. **Stage 4 — Technical Gate:** `pwsh -File verify.ps1` exits `0` (all 14 steps, incl. automated multi-slice `createLocalLightManager` cap gate `medium <= 6`, `high <= 10`, plus Loop v5.5 `checkPromptParity` and `checkLod1TextureShare` gates in `verify-architecture.mjs`).
5. **Stage 5 — Flat Quad Critics:** 4 parallel fresh `research` subagents ([CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md)); ALL 4 `averageScore >= 8.0`, min dim `>= 7`, `criticalDefects: []`.
6. **Stage 6 — Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`, max 3 rounds):** Tag each fix `L0|L1|L2|L3`; **No-Band-Aid Rule** (`L0` edits Blender `.py` + 8-tile turntable); `before | after` diff strips; re-verify + 4 brand-new Critics; escalate after 3 failed rounds.

## Non-Negotiable Rules
- Never weaken budgets, delete/skip tests, raise SLOC/CC/draw/tri/VRAM/WASM limits, add `@ts-ignore`, silence lints, hand-edit `docs/CODEBASE_MAP.json`, or self-grade.
- Presets/budgets live in [web/tests/perf-budgets.json](web/tests/perf-budgets.json), [web/tests/arch-budgets.json](web/tests/arch-budgets.json), [assets/asset-budgets.json](assets/asset-budgets.json), and [assets/material-palette.json](assets/material-palette.json).

## SSOT Contracts & Skills
| Topic | File |
| --- | --- |
| Architecture, Primitives Catalog & Slice Blueprint | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Recursive Agent Tree, Fan-Out & Prompt Templates | [docs/RECURSIVE_AGENTS.md](docs/RECURSIVE_AGENTS.md) |
| Visual Bar, Lighting, Materials & Anti-Slop | [docs/ART_BIBLE.md](docs/ART_BIBLE.md) |
| GLSL NaN-Safety, Surface Patches & Post Stack | [docs/SHADER_COOKBOOK.md](docs/SHADER_COOKBOOK.md) |
| Presets, Draw/Tri/VRAM Budgets & Invariants | [docs/PERFORMANCE_BUDGETS.md](docs/PERFORMANCE_BUDGETS.md) |
| Living World, `WorldClock`, P2P & Decay Invariants | [docs/LIVING_WORLD.md](docs/LIVING_WORLD.md) |
| 8-Pillar Feature Definition of Done | [docs/QUALITY_BAR.md](docs/QUALITY_BAR.md) |
| Quad-Critic Rubric, JSON Schema & Prompts | [docs/CRITIC_RUBRIC.md](docs/CRITIC_RUBRIC.md) |
| Skills | [feature-loop](.agents/skills/bloodgame-feature-loop/SKILL.md) · [lookdev](.agents/skills/bloodgame-lookdev/SKILL.md) · [art-asset](.agents/skills/bloodgame-art-asset/SKILL.md) · [architecture](.agents/skills/bloodgame-architecture/SKILL.md) |
