# BloodGame — Agent-First Architecture Contract (Loop v6.1)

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
    │   ├── actors.blood             # Actor stepping & unoccupied vehicle lookup helpers
    │   ├── camera.blood             # Chase & over-the-shoulder camera math
    │   ├── emit.blood               # Scene instance emission
    │   ├── snapshot.blood           # Snapshot serialize/apply & telemetry write
    │   └── world.blood              # COMPOSITION ROOT (<= 300 SLOC)
    ├── slices/
    │   ├── vehicle/                 # Isolated slice (vehicle.blood, trails.blood, vehicle_tests.blood)
    │   ├── character/               # Isolated slice (character.blood, character_wire.blood, character_tests.blood)
    │   ├── interactions/            # Isolated slice (inventory.blood, lockup.blood, interactions_tests.blood)
    │   ├── boulevard/               # Isolated slice (boulevard.blood, furniture.blood, boulevard_tests.blood)
    │   ├── foliage/                 # Isolated slice (slots.blood, foliage.blood, particles.blood, foliage_tests.blood)
    │   ├── fuel/                    # Isolated slice (fuel.blood, fuel_wire.blood, fuel_tests.blood)
    │   ├── skyline/                 # Isolated slice (skyline.blood, skyline_wire.blood, skyline_tests.blood)
    │   └── traffic/                 # Isolated slice (traffic.blood, traffic_wire.blood, traffic_tests.blood)
    └── ffi/
        └── wasm_exports.blood       # Thin `sim_*` C ABI facade (`entry: "sim.root"`)

web/src/                             # Dumb Three.js projector + WebRTC + Web Audio
├── engine/                          # Zero slice/app imports!
│   ├── abi.ts                       # Tier 1 Protocol ABI (1:1 mirror of sim/core/abi.blood)
│   ├── wasm.ts                      # SimBridge over WASM linear memory
│   ├── pool.ts                      # Pre-allocated InstancedMesh & GLTF pool helpers + VRAM estimator
│   ├── shader-utils.ts              # chainOnBeforeCompile, ValueModeEffect, LUT3D, calibration rig
│   ├── aov-modes.ts                 # AOV mode switching (beauty/clay/value/roughness/normal/albedo/ao)
│   ├── renderer-core.ts             # AgX + cobalt N8AO + Bloom + LUT3D + sRGB SMAA + unclamped PMREM + createInteriorEnvTexture
│   ├── atmosphere.ts                # Analytical exponential height fog + Mie sun-inscatter
│   ├── sky.ts                       # Procedural/HDRI sky + pinpoint stars
│   ├── materials.ts                 # loadPbrSet, macro variation, foliage wind patches
│   ├── surface-patches.ts           # Vertex AO/wear, world weathering, wet asphalt, foliage, parallax window, wrap diffuse
│   ├── water.ts                     # Stylized Fresnel/foam/specular water factory
│   ├── decals.ts                    # Pooled ground decals & contact shadows
│   ├── local-lights.ts              # Budgeted local light manager & ground light pools
│   ├── vfx-atlas.ts                 # Startup-baked procedural noise/smoke/glint atlas
│   ├── net.ts                       # Host-authoritative WebRTC DataChannel star topology
│   ├── audio-synth.ts               # Base Web Audio synth & engine/skid loop primitives
│   ├── canvas-stats.ts              # Offscreen pixel statistics sampler
│   ├── character-rig.ts             # Skinned character pool, AnimationMixer & bounds helpers
│   └── slice.ts                     # RenderSlice interface + dispatch table helpers
├── slices/
│   ├── world-abi.ts                 # Tier 2 World ABI (1:1 mirror of sim/game/world/abi.blood)
│   ├── boulevard/                   # Isolated vertical slice (boulevard.ts, dressing.ts, furniture.ts, audio.ts)
│   ├── character/                   # Isolated vertical slice (character.ts, audio.ts)
│   ├── foliage/                     # Isolated vertical slice (foliage.ts, scatter.ts, textures.ts, audio.ts)
│   ├── fuel/                        # Isolated vertical slice (fuel.ts, audio.ts)
│   ├── interactions/                # Isolated vertical slice (interactions.ts, audio.ts)
│   ├── sandbox/                     # Isolated vertical slice (environment.ts, backdrop.ts, vehicle.ts, vfx.ts, audio.ts)
│   ├── skyline/                     # Isolated vertical slice (skyline.ts, shop.ts, audio.ts)
│   └── traffic/                     # Isolated vertical slice (traffic.ts, audio.ts)
├── app/
│   ├── hud.ts                       # Vice Coast HUD DOM wiring
│   ├── world-events.ts              # Host/client P2P world event dispatcher
│   ├── debug-api.ts                 # `window.__GAME_DEBUG__` & Blob Web Worker ticker
│   └── bootstrap.ts                 # COMPOSITION ROOT (<= 300 SLOC)
├── main.ts                          # HTML entrypoint -> bootstrap()
└── turntable.ts                     # Standalone HDRI Studio Turntable entrypoint

assets/                              # Canonical palette + Blender 5.3 modular asset builders
├── material-palette.json            # Canonical dielectric sRGB [38, 230], roughness bands, bevel radii, 256 px/m density
└── scripts/
    ├── lib/                         # blender_utils.py, arm_materials.py, pbr_materials.py, character_utils.py, texture_utils.py (zero slice imports!)
    ├── slices/
    │   ├── boulevard/               # streetlamp.py, fire_hydrant*.py, palm_tree.py, seawall_segment.py, deco_pavilion.py, coastal_bench.py, coastal_bollard.py
    │   ├── character/               # protagonist.py, protagonist_parts.py, protagonist_anims.py
    │   ├── foliage/                 # foliage_common.py, hibiscus_bloom.py, coastal_shrub.py, coastal_fern.py, coastal_hedgerow.py, limestone_boulder.py
    │   ├── fuel/                    # fuel_store.py, fuel_canopy.py, fuel_pump.py, fuel_door.py
    │   ├── interactions/            # weapon_pistol.py, weapon_crowbar.py, weapon_rifle.py, stash_crate.py, security_door.py, stash_house*.py
    │   ├── skyline/                 # deco_hotel*.py, deco_tower*.py, deco_planter_wall.py, neon_billboard.py, hotel_atm.py, coastal_shop*.py
    │   ├── traffic/                 # vice_cruiser.py, vcpd_cruiser.py
    │   └── vehicle/                 # sports_car.py (isolated asset slice)
    └── build_all_assets.py          # COMPOSITION ROOT / thin `--only` orchestrator (<= 300 SLOC)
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
| TS Engine | `web/src/engine/pool.ts` | `createMeshPool`, `extractGltfPools`, `extractGltfPoolsPreserveMaps`, `extractLod1PoolsSharingMaterials`, `collectMaterialTextures`, `composeInstanceMatrix`, `SingleMeshPoolResult`, `extractSingleMeshPool`, `disposeGltfScene`, `disposeGltfGeometriesOnly`, `disposeGltfTexturesAndScene`, `flushMeshPools`, `estimateTextureVramMB` |
| TS Engine | `web/src/engine/wasm.ts` | `BASE_TELEMETRY_FLOATS`, `SimBridge`, `WorldAbiConfig`, `PlayerState`, `SimTelemetry` |
| TS Engine | `web/src/engine/renderer-core.ts` | `createRenderPipeline`, `createInteriorEnvTexture`, `QualityTier`, `RenderMode`, `RenderPipelineOptions`, `RenderPipelineHandle` (`AgX` tone mapping, cobalt-tinted `N8AO`, sRGB-space `SMAA`, unclamped PMREM) |
| TS Engine | `web/src/engine/shader-utils.ts` | `chainOnBeforeCompile`, `ValueModeEffect`, `clamp01`, `smoothstep`, `seededUnit`, `createViceCoastLut3D`, `createRoughnessAovMaterialCache`, `createCalibrationRig` |
| TS Engine | `web/src/engine/aov-modes.ts` | AOV diagnostic mode caches & switcher (`beauty`, `clay`, `value`, `roughness`, `normal`, `albedo`, `ao`) with full `SkinnedMesh` vertex skinning support |
| TS Engine | `web/src/engine/character-rig.ts` | `SkinnedRigInstance`, `SkinnedCharacterPool`, `createSkinnedCharacterPool` (`SkeletonUtils.clone`), `updateRigAnimation` (Blood-tick deterministic cross-fading), `computeSkinnedBounds`, `attachHandItem`, `HandItemController` |
| TS Engine | `web/src/engine/atmosphere.ts` | Analytical exponential height fog + Mie sun-inscatter patch/system |
| TS Engine | `web/src/engine/sky.ts` | `SKY_VERT`, `SKY_FRAG`, `createPinpointStars`, `createSkySystem` |
| TS Engine | `web/src/engine/materials.ts` | `PbrTextureSet`, `loadPbrSet` (optional resolution/ext options), `applyMacroVariationPatch`, `FoliageWindHandle`, `applyFoliageWindPatch` |
| TS Engine | `web/src/engine/surface-patches.ts` | `applyVertexAoWearPatch`, `applyWorldWeatheringPatch`, `applyWetAsphaltPatch`, `applyStylizedFoliagePatch` (incl. optional `useImpulse`), `applyParallaxWindowPatch`, `applyWrapDiffusePatch` |
| TS Engine | `web/src/engine/water.ts` | `createStylizedWater` (6-swell + 6-cross-chop domain-warped ocean, scalloped surf pockets, sunset glitter, horizon haze) |
| TS Engine | `web/src/engine/decals.ts` | `createDecalPool`, `createContactShadowPool` |
| TS Engine | `web/src/engine/local-lights.ts` | `createLocalLightManager` (`setMaxActive`: `4` medium / `6` high), `createGroundLightPool` |
| TS Engine | `web/src/engine/vfx-atlas.ts` | `createVfxAtlas`, `VfxAtlasHandle` |
| TS Engine | `web/src/engine/net.ts` | `P2PNet`, `NetMode`, `SignalKind`, `NetStatus`, `WorldEvent`, `P2PCallbacks` |
| TS Engine | `web/src/engine/audio-synth.ts` | `AudioSynthBase` (incl. stereo panning & distance gain), `EngineSkidLoop` |
| TS Engine | `web/src/engine/canvas-stats.ts` | `sampleCanvasStats`, `CanvasStats` |
| Asset Spec | `assets/material-palette.json` | Canonical per-feature material slices (dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, texel density `256 px/m`) |
| Py Asset Lib | `assets/scripts/lib/blender_utils.py` | `REPO_ROOT`, `SOURCES_DIR`, `TEX_DIR`, `RGBA`, `srgb_to_linear`, `hex_to_linear`, `paint_obj`, `make_box`, `rounded_rect_pts`, `make_bmesh_beveled_box`, `make_beveled_box`, `apply_bevel_and_weighted_normals` (`WEIGHTED_NORMAL` `FACE_AREA`, Blender 5.3 safe — no `use_auto_smooth`), `bake_ao_cavity_height_vcol` (`COLOR_0`: `R=AO, G=curvature, B=height`), `transfer_dome_normals`, `reground_z0`, `apply_box_uv`, `clear_scene`, `mesh_objs`, `tri_count`, `box_matrix`, `world_bounds`, `apply_transform_and_unparent`, `decimate_object`, `join_and_assign`, `drop_unused_images`, `downscale_scene_images(max_dim=1024)`, `export_glb`, `export_lod1_glb` |
| Py Asset Lib | `assets/scripts/lib/arm_materials.py` | `SRGB_MIN`, `SRGB_MAX`, `clamp_dielectric_srgb`, `clamp_nor_gl`, `pack_jpeg_image`, `soften_vcol`, `make_arm_pbr_mat` (hard ARM `occlusionTexture` + neutral packed-channel guards) |
| Py Asset Lib | `assets/scripts/lib/pbr_materials.py` | `ensure_node_tree`, `wire_gltf_occlusion` (`glTF Material Output` `Occlusion` socket), `make_pbr_mat`, `make_matte_dielectric_mat`, `make_satin_alloy_mat`, `make_clearcoat_paint_mat(coat_weight=1.0)`, `make_emissive_mat`, `make_tinted_glass_mat` (dielectric Fresnel glass), `make_textured_pbr_mat`, `make_stucco_material` |
| Py Asset Lib | `assets/scripts/lib/texture_utils.py` | `hex_rgb_srgb`, `tile_noise`, `tileable_fbm`, `fbm_tile`, `voronoi_edge_tile`, `height_to_normal`, `encode_rgb_png`, `encode_rgba_png`, `pack_rgb_png`, `pack_rgba_png`, `load_image_np`, `SDF_GLYPHS`, `text_dist`, `strip_glb_lod1_suffixes` |
| Py Asset Lib | `assets/scripts/lib/character_utils.py` | `find_armature`, `find_meshes_for_armature`, `evaluated_mesh_bounds`, `clear_pose`, `detect_character_facing_rot_z`, `normalize_rigged_character`, `keyframe_world_bone_rot`, `push_action_to_nla`, `repair_dielectric_pbr_orm` |
| Test Lib | `web/tests/lib/harness.mjs`, `web/tests/lib/image-tools.mjs` | Shared Playwright launch/capture harness, `assertInFrame`, `assertBoxInFrame` (8-corner AABB), `computeImageMetrics`, `computeRegionLightingMetrics`, & image diff/contact-sheet helpers (`48px` dedicated filmstrip footer) |

## 3. Two-Tier Wire ABI & Flags Contract

- **Tier 1 — Protocol ABI** (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`): cross-game fixed contract (`INSTANCE_STRIDE = 14`, `MAX_PLAYERS = 8`, `PLAYER_TELEMETRY_FLOATS = 6`, `SNAPSHOT_HEADER_FLOATS = 4`, `SNAPSHOT_PLAYER_FLOATS = 10`).
- **Tier 2 — World ABI** (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`): game-specific wire tags (`TELEMETRY_FLOATS = 102`, `SNAPSHOT_MAGIC = 1350.0`, `SNAPSHOT_CLOCK_OFFSET = 84`, `SNAPSHOT_FX_OFFSET = 86`, `SNAPSHOT_CHAR_OFFSET = 92`, `SNAPSHOT_CHAR_SFX_OFFSET = 172`, `SNAPSHOT_INV_OFFSET = 180`, `SNAPSHOT_WORLD_INT_OFFSET = 228`, `SNAPSHOT_BOULEVARD_OFFSET = 244`, `SNAPSHOT_FUEL_OFFSET = 340`, `SNAPSHOT_SKYLINE_OFFSET = 368`, `SNAPSHOT_TRAFFIC_OFFSET = 396`, `SNAPSHOT_FOLIAGE_OFFSET = 468`, `SNAPSHOT_FLOATS = 512`, `MAX_INSTANCES = 2048`, `MESH_*` incl. `MESH_CHARACTER = 4`, `MESH_STASH_HOUSE = 12`..`MESH_SKID = 22`, `MESH_SIDEWALK = 24`, `MESH_STREETLAMP = 26`, `MESH_HYDRANT = 28`, `MESH_PALM = 30`, `MESH_SEAWALL = 32`, `MESH_WATER_SPRAY = 34`, `MESH_PAVILION = 36`, `MESH_BENCH = 38`, `MESH_BOLLARD = 40`, `MESH_FUEL_STORE = 42`, `MESH_FUEL_CANOPY = 44`, `MESH_FUEL_PUMP = 46`, `MESH_FUEL_DOOR = 48`, `MESH_FIREBALL = 50`, `MESH_DECO_HOTEL = 52`, `MESH_DECO_TOWER = 54`, `MESH_DECO_PLANTER = 56`, `MESH_NEON_BILLBOARD = 58`, `MESH_HOTEL_ATM = 60`, `MESH_VICE_CRUISER = 62`, `MESH_VCPD_CRUISER = 64`, `MESH_COASTAL_SHRUB = 66`..`MESH_ROCK_SPARK = 80`, `MESH_COASTAL_SHOP = 82`, `MESH_COASTAL_SHOP_DOOR = 84`).
- **Instance slot 13 (`flags_or_alpha`) & bit reservations:**
  - Solid/vehicle/box/prop mesh kinds treat slot 13 as a bitmask: bits `0..3` are engine protocol flags (`FLAG_EMISSIVE = 1`, `FLAG_SHINY = 2`, `FLAG_BRAKING = 4`); bits `4..8` are reserved for slice-local flags.
  - Particle/decal mesh kinds (`MESH_SMOKE`, `MESH_SKID`, `MESH_LEAF_BURST`, `MESH_ROCK_CHIP`, `MESH_ROCK_DUST`, `MESH_ROCK_SPARK`) treat slot 13 as a normalized opacity fade scalar in `[0.0, 1.0]`. Note: `PARTICLE_SPARK` (`MESH_ROCK_SPARK = 80`) encodes world velocity `(vx, vy, vz)` inside instance rotation slots `[4, 5, 6]`.
  - `input_bits` bits `0..3` are engine driving flags (`W/S/A/D`); bits `4..15` are action and weapon-slot flags (`INPUT_INTERACT = 16` .. `INPUT_SLOT_4 = 16384`).
- **`MAX_INSTANCES` invariant:** Both `sim/game/world/world.blood` (`Vec.with_capacity(MAX_INSTANCES * INSTANCE_STRIDE)`) and Three.js `InstancedMesh` pools pre-allocate once at startup — zero per-frame heap allocation.
- **Tier 2 ABI & Client State Sync Invariants (Loop v5.4):** Whenever Tier 2 ABI constants expand (`TELEMETRY_FLOATS` / `SNAPSHOT_FLOATS`), sync `sim/game/ffi/wasm_exports.blood` smoke-test array sizes in the same change (`web/src/engine/wasm.ts` reads extra floats via `BASE_TELEMETRY_FLOATS`). Step client-side transient VFX/particle lifetimes inside `world.apply_snapshot` so client bursts decay cleanly to `0`. Drive dynamic world lights and ground light pools directly from Blood-emitted state — never duplicate static lamp/prop anchor coordinates or terrain curves across Blood and TypeScript. Multi-slice `createLocalLightManager` caps (`medium <= 4`, `high <= 6`) are machine-enforced by `web/tests/verify-architecture.mjs`.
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

For multi-asset or multi-slice builds, apply the **Loop v5.1 Recursive Multi-Agent Tree** ([RECURSIVE_AGENTS.md](RECURSIVE_AGENTS.md)): `D0 -> D1 -> D2 -> D3` (max depth 3), disjoint `OWNED_PATHS` / `FORBIDDEN_PATHS`, locked composition roots, local gates before bubble-up, `<= 25`-line handoffs, and flat fresh-context `research` Critics.

| Specialist Role | Disjoint Owned Paths | Must NOT Touch |
| --- | --- | --- |
| Asset Specialist | `assets/scripts/slices/<name>/*`, `assets/manifest.json` | `sim/`, `web/src/`, `build_all_assets.py` (orchestrator wiring done once) |
| Blood Sim & P2P Specialist | `sim/game/slices/<name>/*` (Wave A also updates `sim/game/world/*`, `sim/game/ffi/*` if needed) | `web/src/slices/*`, `assets/scripts/*` |
| Lighting / Env / VFX Specialist | `web/src/slices/<name>/*` (or disjoint files in `web/src/engine/`) | `web/src/app/bootstrap.ts`, `sim/`, other slices |
| Integrator (main agent) | `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`, `docs/CODEBASE_MAP.json` | — |
