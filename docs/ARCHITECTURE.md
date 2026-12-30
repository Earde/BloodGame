# BloodGame — Agent-First Architecture Contract (Loop v3.4)

> **Core Principle:** Every system is organized as thin, reusable primitives + isolated vertical slices + minimal composition roots. AI agents read `docs/ARCHITECTURE.md` and `docs/CODEBASE_MAP.json` **first**, reuse existing primitives, and edit only the disjoint slice files they own.

## 1. Three-Layer Topology

```text
sim/                                 # Blood -> wasm32-unknown-unknown (Workspace: ["core", "game"])
├── core/                            # namespace sim.core — deps: [], caps: []
│   ├── abi.blood                    # Tier 1 Protocol ABI (INSTANCE_STRIDE=14, MAX_PLAYERS=8, INPUT_*, FLAG_*)
│   ├── math.blood                   # Rng, clamp/lerp/smoothstep/wrap_angle/ease_*
│   ├── clock.blood                  # WorldClock, step_clock, night_factor, wrap_hours
│   ├── collision.blood              # Aabb2, Circle2, Ray2, PushOut2, push_out_*, ray_vs_*, resolve_circle_pair
│   ├── destructible.blood           # Destructible state machine (INTACT -> FALLING -> BROKEN -> REPAIRING)
│   ├── interactable.blood           # Interactable state machine (IDLE / ACTIVE / BROKEN / COOLDOWN)
│   ├── identity.blood               # EntityIdentity + deterministic tint/scale/yaw variant helpers
│   └── cursor.blood                 # FloatCursor (safe snapshot R/W) + push_instance helper
└── game/                            # namespace sim / sim.world / sim.slices.*
    ├── world/
    │   ├── abi.blood                # Tier 2 World ABI (TELEMETRY_FLOATS, SNAPSHOT_*, MAX_INSTANCES, MESH_*)
    │   ├── camera.blood             # Chase camera math
    │   ├── emit.blood               # Scene instance emission
    │   ├── snapshot.blood           # Snapshot serialize/apply & telemetry write
    │   └── world.blood              # COMPOSITION ROOT (<= 300 SLOC)
    ├── slices/
    │   └── vehicle/                 # Isolated slice (vehicle.blood, trails.blood, vehicle_tests.blood)
    └── ffi/
        └── wasm_exports.blood       # Thin `sim_*` C ABI facade (`entry: "sim.root"`)

web/src/                             # Dumb Three.js projector + WebRTC + Web Audio
├── engine/                          # Zero slice/app imports!
│   ├── abi.ts                       # Tier 1 Protocol ABI (1:1 mirror of sim/core/abi.blood)
│   ├── wasm.ts                      # SimBridge over WASM linear memory
│   ├── pool.ts                      # Pre-allocated InstancedMesh & GLTF pool helpers + VRAM estimator
│   ├── shader-utils.ts              # chainOnBeforeCompile, ValueModeEffect, LUT3D, AOV, calibration rig
│   ├── renderer-core.ts             # Tiered CSM + N8AO + Bloom + LUT3D + SMAA composer
│   ├── sky.ts                       # Procedural/HDRI sky + stars
│   ├── materials.ts                 # loadPbrSet, macro variation, foliage wind patches
│   ├── vfx-atlas.ts                 # Startup-baked procedural noise/smoke/glint atlas
│   ├── net.ts                       # Host-authoritative WebRTC DataChannel star topology
│   ├── audio-synth.ts               # Base Web Audio synth & engine/skid loop primitives
│   ├── canvas-stats.ts              # Offscreen pixel statistics sampler
│   └── slice.ts                     # RenderSlice interface + dispatch table helpers
├── slices/
│   ├── world-abi.ts                 # Tier 2 World ABI (1:1 mirror of sim/game/world/abi.blood)
│   └── sandbox/                     # Isolated vertical slice (environment.ts, vehicle.ts, vfx.ts, audio.ts)
├── app/
│   ├── hud.ts                       # Vice Coast HUD DOM wiring
│   ├── debug-api.ts                 # `window.__GAME_DEBUG__` & Blob Web Worker ticker
│   └── bootstrap.ts                 # COMPOSITION ROOT (<= 300 SLOC)
├── main.ts                          # HTML entrypoint -> bootstrap()
└── turntable.ts                     # Standalone HDRI Studio Turntable entrypoint

assets/scripts/                      # Blender 5.3 modular asset builders
├── lib/                             # blender_utils.py, pbr_materials.py (zero slice imports!)
├── slices/
│   └── vehicle/                     # sports_car.py (isolated asset slice)
└── build_all_assets.py              # COMPOSITION ROOT / thin `--only` orchestrator (<= 300 SLOC)
```

### Why `sim.core` Intentionally Keeps `deps: []`
`sim/core/package.blood` declares `deps: []` and `caps: []` to guarantee:
1. **100% offline determinism** — zero I/O, clock, or external crate drift.
2. **`< 512 KiB` `wasm32-unknown-unknown` binary budget** — zero transitive bloat.
3. **Zero-cycle reuse** — every slice builds directly on `sim.core` without touching other slices or `game/world`.

## 2. Reusable Primitives Catalog (Reuse Before Writing!)

| Layer | File | Exported Symbols |
| --- | --- | --- |
| Blood Core | `sim/core/abi.blood` | `INSTANCE_STRIDE`, `MAX_PLAYERS`, `PLAYER_TELEMETRY_FLOATS`, `SNAPSHOT_HEADER_FLOATS`, `SNAPSHOT_PLAYER_FLOATS`, `FLAG_NONE`, `FLAG_EMISSIVE`, `FLAG_SHINY`, `FLAG_BRAKING`, `INPUT_THROTTLE`, `INPUT_BRAKE`, `INPUT_LEFT`, `INPUT_RIGHT`, `INPUT_INTERACT`, `INPUT_FIRE`, `INPUT_ACTION_ALT` |
| Blood Core | `sim/core/math.blood` | `Rng` (`new`, `next_u32`, `next_unit`, `next_signed`), `abs_f32`, `clamp_f32`, `decode_nonneg_u32`, `ease_in_quad`, `ease_out_cubic`, `lerp_f32`, `sanitize_f32`, `smoothstep_f32`, `wrap_angle` |
| Blood Core | `sim/core/clock.blood` | `DEFAULT_CLOCK_RATE`, `DEFAULT_TIME_OF_DAY`, `WorldClock`, `night_factor`, `step_clock`, `wrap_hours` |
| Blood Core | `sim/core/collision.blood` | `Aabb2`, `Circle2`, `PushOut2`, `Ray2`, `push_out_aabb`, `push_out_circle`, `ray_vs_circle`, `ray_vs_wall_x`, `ray_vs_wall_z`, `resolve_circle_pair` |
| Blood Core | `sim/core/destructible.blood` | `DESTRUCT_INTACT`, `DESTRUCT_FALLING`, `DESTRUCT_BROKEN`, `DESTRUCT_REPAIRING`, `DestructibleConfig`, `Destructible` (`new`, `damage`, `trigger_break`, `step`, `fall_ease`, `repair_ease`), `DestructibleStep` |
| Blood Core | `sim/core/interactable.blood` | `INTERACT_IDLE`, `INTERACT_ACTIVE`, `INTERACT_BROKEN`, `INTERACT_COOLDOWN`, `Interactable` (`new`, `in_range`, `toggle`, `break_it`, `step`) |
| Blood Core | `sim/core/identity.blood` | `EntityIdentity`, `variant_scale`, `variant_tint`, `variant_yaw_offset` |
| Blood Core | `sim/core/cursor.blood` | `FloatCursor` (`new`, `read_f32`, `read_clamped_f32`, `read_u32`, `read_destructible`, `read_interactable`, `write_f32`, `write_destructible`, `write_interactable`), `push_instance` |
| TS Engine | `web/src/engine/abi.ts` | Exact 1:1 mirror of `sim/core/abi.blood` |
| TS Engine | `web/src/engine/slice.ts` | `AtmosphereState`, `SliceContext`, `InstanceHandler`, `RenderSlice`, `buildDispatchTable`, `dispatchInstances` |
| TS Engine | `web/src/engine/pool.ts` | `createMeshPool`, `extractGltfPools`, `collectMaterialTextures`, `composeInstanceMatrix`, `SingleMeshPoolResult`, `extractSingleMeshPool`, `disposeGltfScene`, `flushMeshPools`, `estimateTextureVramMB` |
| TS Engine | `web/src/engine/wasm.ts` | `SimBridge`, `WorldAbiConfig`, `PlayerState`, `SimTelemetry` |
| TS Engine | `web/src/engine/renderer-core.ts` | `createRenderPipeline`, `QualityTier`, `RenderMode`, `RenderPipelineOptions`, `RenderPipelineHandle` |
| TS Engine | `web/src/engine/shader-utils.ts` | `chainOnBeforeCompile`, `ValueModeEffect`, `clamp01`, `smoothstep`, `createViceCoastLut3D`, `createRoughnessAovMaterialCache`, `createCalibrationRig` |
| TS Engine | `web/src/engine/sky.ts` | `SKY_VERT`, `SKY_FRAG`, `createPinpointStars`, `createSkySystem` |
| TS Engine | `web/src/engine/materials.ts` | `PbrTextureSet`, `loadPbrSet`, `applyMacroVariationPatch`, `FoliageWindHandle`, `applyFoliageWindPatch` |
| TS Engine | `web/src/engine/vfx-atlas.ts` | `createVfxAtlas`, `VfxAtlasHandle` |
| TS Engine | `web/src/engine/net.ts` | `P2PNet`, `NetMode`, `SignalKind`, `NetStatus`, `WorldEvent`, `P2PCallbacks` |
| TS Engine | `web/src/engine/audio-synth.ts` | `AudioSynthBase`, `EngineSkidLoop` |
| TS Engine | `web/src/engine/canvas-stats.ts` | `sampleCanvasStats`, `CanvasStats` |
| Py Asset Lib | `assets/scripts/lib/blender_utils.py` | `REPO_ROOT`, `SOURCES_DIR`, `TEX_DIR`, `RGBA`, `srgb_to_linear`, `hex_to_linear`, `paint_obj`, `make_box`, `apply_box_uv`, `clear_scene`, `mesh_objs`, `tri_count`, `box_matrix`, `world_bounds`, `apply_transform_and_unparent`, `decimate_object`, `join_and_assign`, `downscale_scene_images` |
| Py Asset Lib | `assets/scripts/lib/pbr_materials.py` | `ensure_node_tree`, `make_pbr_mat`, `make_matte_dielectric_mat`, `make_satin_alloy_mat`, `make_clearcoat_paint_mat`, `make_emissive_mat`, `make_tinted_glass_mat`, `make_textured_pbr_mat`, `make_stucco_material` |
| Test Lib | `web/tests/lib/harness.mjs`, `web/tests/lib/image-tools.mjs` | Shared Playwright launch/capture harness, `assertInFrame`, `computeImageMetrics`, `computeRegionLightingMetrics`, & image diff/contact-sheet helpers |

## 3. Two-Tier Wire ABI & Flags Contract

- **Tier 1 — Protocol ABI** (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`): cross-game fixed contract (`INSTANCE_STRIDE = 14`, `MAX_PLAYERS = 8`, `PLAYER_TELEMETRY_FLOATS = 6`, `SNAPSHOT_HEADER_FLOATS = 4`, `SNAPSHOT_PLAYER_FLOATS = 10`).
- **Tier 2 — World ABI** (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`): game-specific wire tags (`TELEMETRY_FLOATS = 24`, `SNAPSHOT_MAGIC = 1341.0`, `SNAPSHOT_FLOATS = 92`, `MAX_INSTANCES = 292`, `MESH_*`).
- **Instance slot 13 (`flags_or_alpha`) & bit reservations:**
  - Solid/vehicle/box/prop mesh kinds treat slot 13 as a bitmask: bits `0..3` are engine protocol flags (`FLAG_EMISSIVE = 1`, `FLAG_SHINY = 2`, `FLAG_BRAKING = 4`); bits `4..7` are reserved for slice-local flags.
  - Particle/decal mesh kinds (`MESH_SMOKE`, `MESH_SKID`) treat slot 13 as a normalized opacity fade scalar in `[0.0, 1.0]`.
  - `input_bits` bits `0..3` are engine driving flags (`W/S/A/D`); bits `4..7` are `INPUT_INTERACT = 16`, `INPUT_FIRE = 32`, `INPUT_ACTION_ALT = 64`.
- **`MAX_INSTANCES` invariant:** Both `sim/game/world/world.blood` (`Vec.with_capacity(MAX_INSTANCES * INSTANCE_STRIDE)`) and Three.js `InstancedMesh` pools pre-allocate once at startup — zero per-frame heap allocation.
- Both ABI pairs are **machine-verified 1:1** by `web/tests/verify-architecture.mjs`.

## 4. 1-Page Blueprint: Anatomy of a New Slice

Adding a new vertical slice (e.g. `lamps` — destructible streetlamps):

1. **Blood slice (`sim/game/slices/lamps/`):**
   - `lamps.blood`: fixed-capacity struct using `sim.core.{Destructible, EntityIdentity, Ray2, push_instance}`; **never** imports `game/world` or another slice.
   - `lamps_tests.blood`: happy path, determinism, edge cases, snapshot round-trip via `FloatCursor`.
2. **Blender asset slice (`assets/scripts/slices/lamps/`):**
   - `streetlamp.py`: reuses `lib.blender_utils` & `lib.pbr_materials`; **never** imports another asset slice.
   - Register 1 line in `assets/scripts/build_all_assets.py` `BUILDERS` dict.
3. **Web render slice (`web/src/slices/lamps/`):**
   - `lamps.ts`: exports `createLampsSlice(ctx: SliceContext, ...): RenderSlice`, returning `{ id: 'lamps', handlers: [[MESH_LAMP, handler]], trackedTextures, beginFrame, endFrame, applyQuality, dispose }`. Reuses `engine/pool.ts`, `engine/materials.ts`, `slices/world-abi.ts`.
4. **1-line composition-root registrations (only after Wave B slices finish!):**
   - `sim/game/world/abi.blood` + `web/src/slices/world-abi.ts`: add `MESH_LAMP` tag (1:1).
   - `sim/game/world/world.blood` (+ `emit.blood` / `snapshot.blood`): hold pool, step, emit, serialize.
   - `web/src/app/bootstrap.ts`: add `lampsSlice` to `slices: RenderSlice[]`.
5. **Regenerate map & verify:**
   ```powershell
   npm --prefix web run map
   node web/tests/verify-architecture.mjs
   ```

## 5. Machine-Enforced Budgets & Recursive Parallel Ownership

Budgets live in [web/tests/arch-budgets.json](../web/tests/arch-budgets.json) and are enforced as **Step 1/14** of `pwsh -File verify.ps1`:
- Production files (`.blood`, `.ts`, `.py`, `.mjs`): `<= 450` SLOC
- Composition roots (`sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`): `<= 300` SLOC
- Test/scenario files (`*_tests.blood`, `web/tests/scenarios/*.mjs`, `web/tests/test-*.mjs`): `<= 800` SLOC
- Non-test Blood functions: `cc <= 30`, `exprs <= 1000`
- Zero module cycles, zero cross-slice deps, zero core-to-game / slice-to-world / engine-to-slice / lib-to-slice imports, zero `@ts-ignore`, zero dead `.ts`/`.py` files, `blood lint --dead --entry=sim.root sim` exits `0`, 1:1 ABI parity, fresh `docs/CODEBASE_MAP.json`.

For multi-asset or multi-slice builds, apply the **Loop v3.4 Recursive Multi-Agent Tree** ([RECURSIVE_AGENTS.md](RECURSIVE_AGENTS.md)): `D0 Coordinator` -> `D1 Domain Leads` -> `D2 Slice Leads` -> `D3 Micro-Specialists` (max depth 3). Every node owning `>= 2` independent assets, `>= 2` independent slices/files, or `> ~200` SLOC across distinct concerns fans out in parallel with strictly disjoint `OWNED_PATHS` / `FORBIDDEN_PATHS`, locked composition roots, local checks before bubble-up, and `<= 25`-line handoffs. Fresh-context `research` Critics remain flat under `D0`.

| Specialist Role | Disjoint Owned Paths | Must NOT Touch |
| --- | --- | --- |
| Asset Specialist | `assets/scripts/slices/<name>/*`, `assets/manifest.json` | `sim/`, `web/src/`, `build_all_assets.py` (orchestrator wiring done once) |
| Blood Sim & P2P Specialist | `sim/game/slices/<name>/*` (Wave A also updates `sim/game/world/*`, `sim/game/ffi/*` if needed) | `web/src/slices/*`, `assets/scripts/*` |
| Lighting / Env / VFX Specialist | `web/src/slices/<name>/*` (or disjoint files in `web/src/engine/`) | `web/src/app/bootstrap.ts`, `sim/`, other slices |
| Integrator (main agent) | `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`, `docs/CODEBASE_MAP.json` | — |
