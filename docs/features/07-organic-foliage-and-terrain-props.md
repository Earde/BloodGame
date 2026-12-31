# Feature Spec: Organic CC0 3D Coastal Shrubs, Ferns, Hedgerows & Sculpted Limestone Boulders

- **Slug:** `07-organic-foliage-and-terrain-props`
- **Status:** `Approved` (R27 — 5/5 Critics PASS, mean `8.26 / 10.0`, `0` critical defects)
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (8-Stage Loop v6.1)
- **Archetype(s):** `world-prop-env`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md)):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 Assets & 8-Tile Turntable Critic (`coastal_shrub.glb`, `coastal_fern.glb`, `coastal_hedgerow.glb`, `limestone_boulder.glb` + `*_lod1.glb`)
  - `[x]` Stage 3A Wave A Blood Sim (`sim/game/slices/foliage/`), Tier 2 ABI, `spatial_tests.blood`
  - `[x]` Stage 3B Parallel Craft (`web/src/slices/foliage/`, `backdrop.ts` cleanup, `surface-patches.ts` impulse sway, Audio, Scenario `07`, P2P Phase 1H) + Pre-Critic
  - `[x]` Stage 4 `verify.ps1` (14 steps) — `[x]` Stage 5 Flat 5-Critic Panel (R27) — `[x]` Stage 6 `L0->L3` Polish — `[x]` Stage 7 Meta-Retrospective (`checkNoProceduralFoliageOrRockSlop`)

## 1. Player Fantasy & Goal
Eliminate every flat Canvas-2D cross-card bush (`buildDuneShrubGeo`) and perturbed dodecahedron rock (`buildLimestoneOutcropGeo`) from BloodGame. Replace them with **4 authentic PolyHaven CC0 3D organic models** featuring dome-transferred normals, `COLOR_0` AO/cavity/height bakes, hard ARM occlusion, mip-bleed alpha cutouts, and distance-based `LOD0 -> LOD1` switching. Make coastal vegetation **physically alive**: swaying gently with the `WorldClock` sea breeze, rustling and bending away when players or cars brush past, shedding tumbling leaf bursts when shot or rammed, crushing flat under fast vehicles, regrowing over 24 seconds, and pairing with **solid coquina limestone boulders** that provide real cover and spark ricochets.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible`, `DESTRUCT_INTACT`, `DESTRUCT_BROKEN`, `Circle2`, `push_out_circle`, `Rng`, `FloatCursor`, `push_instance`, `FLAG_NONE` (slice bit 4: `sim.slices.foliage.FLAG_RUSTLING`).
  - `web/src/engine/`: `extractGltfPoolsPreserveMaps`, `extractLod1PoolsSharingMaterials`, `disposeGltfGeometriesOnly`, `createMeshPool`, `composeInstanceMatrix`, `flushMeshPools`, `applyStylizedFoliagePatch`, `applyWorldWeatheringPatch`, `chainOnBeforeCompile`.
  - `assets/scripts/lib/`: `blender_utils.py` (`bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `reground_z0`, `export_glb`, `export_lod1_glb`, `drop_unused_images`), `arm_materials.py` (`make_arm_pbr_mat`), `texture_utils.py` (`load_image_np`, `pack_rgb_png`, `pack_rgba_png`, `hex_rgb_srgb`).
- **Disjoint slice dirs & owners:**
  - `sim/game/slices/foliage/` (`slots.blood`, `foliage.blood`, `particles.blood`, `foliage_tests.blood`)
  - `assets/scripts/slices/foliage/` (`__init__.py`, `foliage_common.py`, `hibiscus_bloom.py`, `coastal_shrub.py`, `coastal_fern.py`, `coastal_hedgerow.py`, `limestone_boulder.py`)
  - `web/src/slices/foliage/` (`foliage.ts`, `scatter.ts`, `textures.ts`, `audio.ts`)
- **1-line root registrations (`D0` only):** `sim/game/world/world.blood`, `sim/game/world/emit.blood`, `sim/game/world/actors.blood`, `sim/game/world/snapshot.blood`, `sim/game/world/abi.blood`, `sim/game/ffi/wasm_exports.blood`, `web/src/app/bootstrap.ts`, `web/src/app/world-events.ts`, `web/src/app/debug-api.ts`, `web/src/slices/world-abi.ts`, `assets/scripts/build_all_assets.py`.
- **New shared engine extension:** optional `useImpulse?: boolean` in `applyStylizedFoliagePatch` (`web/src/engine/surface-patches.ts`) adding per-instance `attribute vec3 aFoliageImpulse` for rustle bend/flutter/crush without changing existing palm shaders.
- **Note on SLOC caps:** Do NOT grow `assets/scripts/lib/blender_utils.py` (`443/450` SLOC). Cleanup of `web/src/slices/sandbox/backdrop.ts` drops it from `445` → `~325` SLOC.

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Palette slice (`assets/material-palette.json`):** dielectric **sRGB `[38, 230]`**, matte limestone `0.88–0.92`, matte-satin foliage `0.58–0.84`, `foliage_shrub_leaf` (`#3f6f32`), `foliage_fern_frond` (`#528c42`), `foliage_hedge_leaf` (`#32682f`), `foliage_hedge_bloom` (`#d83856`), `foliage_stem_bark` (`#69533e`), `foliage_limestone_coquina` (`#c6b89e`), `foliage_limestone_crevice` (`#786f5f`).
- **Hero illumination & Vista Closure:** Golden-hour coral-amber key (`17.6h`) raking across sculpted limestone crevices and backlighting translucent dome-normal fern/shrub canopies; static cached `LOD1` organic dune/park scatter closes west coastal park, promenade ends, and east beach dunes seamlessly.
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Promenade 3/4 establishing along east/west margin | Sculpted 3D foliage + coquina boulder vs warm concrete/sand | Golden Hour breeze sway |
  | `02-closeup-detail` | Tight low-angle macro at hero boulder + fern/shrub cluster | Stratified rock AO, translucent frond veins, tumbling leaf particles | Rustled / crushed + ricochet |
  | `03-overview` | Elevated wide coastal overview | Zero Canvas cross-cards or dodecahedron rocks across dunes & park | Full density + LOD1 |
- **Collider-to-GLB & Clearance Table (1:1 parity, clears road `[-9.0, 9.0]`, buildings & boulevard props):**
  | Entity / Asset | Blood Radius / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `coastal_shrub.glb` | `r = 0.85 m`, soft trigger | `X[1.25..1.75] Y[0.75..1.35] Z[1.1..1.9]`, `minY ~ 0.0` | Clears road, buildings & props | `[x] 1:1` |
  | `coastal_fern.glb` | `r = 0.65 m`, soft trigger | `X[1.0..1.75] Y[0.50..0.98] Z[1.0..1.75]`, `minY ~ 0.0` | Clears road, buildings & props | `[x] 1:1` |
  | `coastal_hedgerow.glb` | `r = 1.15 m`, soft trigger | `X[2.0..2.65] Y[0.85..1.45] Z[1.1..1.75]`, `minY ~ 0.0` | Clears road, buildings & props | `[x] 1:1` |
  | `limestone_boulder.glb` | `r = 1.05 m`, solid `Circle2` | `X[1.4..2.4] Y[0.75..1.35] Z[1.2..2.1]`, `minY ~ 0.0` | Solid cover, clears road/doors | `[x] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs`):**
  | Asset / PBR | Source URL | License | Target File | Notes |
  | --- | --- | --- | --- | --- |
  | `shrub_04` | https://polyhaven.com/a/shrub_04 | `CC0-1.0` | `coastal_hedgerow.glb` + `_lod1.glb` | Dense flowering coastal hedgerow cluster |
  | `fern_02` | https://polyhaven.com/a/fern_02 | `CC0-1.0` | `coastal_fern.glb` + `_lod1.glb` | Arching tropical sword fern cluster |
  | `shrub_04` | https://polyhaven.com/a/shrub_04 | `CC0-1.0` | `coastal_shrub.glb` + `_lod1.glb` | Lush multi-branch coastal sea-grape shrub (distinct clump assembly & palette) |
  | `boulder_01` | https://polyhaven.com/a/boulder_01 | `CC0-1.0` | `limestone_boulder.glb` + `_lod1.glb` | Sculpted natural rock silhouette (never dodecahedron) |
  | `seaside_rock` | https://polyhaven.com/a/seaside_rock | `CC0-1.0` | `assets/sources/textures/seaside_rock` | Coastal weathered coquina limestone PBR detail |
  | `forest_ground_04` | https://polyhaven.com/a/forest_ground_04 | `CC0-1.0` | `assets/sources/textures/forest_ground_04` | Recessed dark organic mulch inside coastal planter beds |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:** `INTACT -> RUSTLED -> CRUSHED/BROKEN -> REGROWING (24s) -> INTACT` (plus solid `limestone_boulder` cover with bullet spark ricochet).
- **`WorldClock` reactivity:** Per-species sea-breeze sway amplitudes (`0.17` shrub / `0.19` fern / `0.14` hedge) calm gently at night (scaled by `1.0 - night * 0.45`).
- **Player interactions:** Walk/slow-drive rustle + directional lean + leaf puffs; fast vehicle ram (`|speed| > 4.5 m/s`) flattens/crushes foliage with subtle drag; pistol/rifle/melee hits rustle/damage/break shrubs & ricochet sparks/dust/coquina chips off limestone boulders.
- **Recovery:** Crushed foliage holds for `24.0 s` then eases back to `INTACT` over `1.8 s` (shrub/fern) / `2.0 s` (hedge) (`regrow_t` from `0.30` back to `1.0`).
- **Unique identity / zero fake shells:** 36 interactive foliage slots + 12 solid limestone boulders + static cached LOD1 dune/park scatter replacing 100% of old Canvas cards and dodecahedra.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state (`@budget(max_heap_allocs: 0)`):** `SHRUB_COUNT=16`, `FERN_COUNT=12`, derived `HEDGE_COUNT=8` (`FOLIAGE_COUNT=36`), `BOULDER_COUNT=12`, `LEAF_CAP=48`.
- **Tier 2 ABI (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):**
  - `TELEMETRY_FLOATS = 94` (`86..93`: `brokenFoliage`, `rustledFoliage`, `activeLeaves`, `sfxRustleSeq`, `sfxBreakSeq`, `sfxRockChipSeq`, `lastFoliageEventX`, `lastFoliageEventZ`).
  - `SNAPSHOT_MAGIC = 1349.0`, `SNAPSHOT_FOLIAGE_OFFSET = 456`, `SNAPSHOT_FLOATS = 500` (`44` floats: 36 state/timer + 3 sfx seqs + 2 counts + `last_rock_hit_idx` + 2 lean).
  - `MESH_COASTAL_SHRUB = 66`, `MESH_COASTAL_FERN = 68`, `MESH_COASTAL_HEDGE = 70`, `MESH_LIMESTONE_BOULDER = 72`, `MESH_LEAF_BURST = 74`, `MESH_ROCK_CHIP = 76`, `MESH_ROCK_DUST = 78`, `MESH_ROCK_SPARK = 80`.
- **P2P sync:** Host authority over rustle/break/regrow timers + reliable world events (`foliage_rustle`, `foliage_break`, `rock_chip`, zero double-SFX); client spawns leaf burst on break delta and decays transient particles in `apply_snapshot`.
- **Web Audio (`web/src/slices/foliage/audio.ts`):** bandpass noise rustle, crisp branch snap/crush, high-frequency limestone ricochet ping.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `medium <= 195 draws / 650k tris / 360 MB VRAM`, `high <= 240 draws / 900k tris / 448 MB VRAM` (`low` retired).
- **Mitigation:** `512px` recalibrated packed textures, hard LOD1 material sharing (`extractLod1PoolsSharingMaterials`, 0 duplicate VRAM), `castShadow: false` on distant static dune/park scatter, deleting old `shrubPool` & `boulderPool` from `backdrop.ts`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/foliage/foliage_tests.blood` + `sim/game/world/spatial_tests.blood` + `world_tests.blood`.
- **Scenario:** `web/tests/scenarios/07-organic-foliage-and-terrain-props.mjs` (`01..03.png`, `05-night-hero.png`, 8-frame `04-filmstrip.png`, `assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors).
- **P2P:** `web/tests/lib/p2p-phase1h.mjs` wired into `web/tests/verify-p2p.mjs` verifying foliage state sync, audio parity, bounded `clientSpatial` (`lastPan`, `lastDistGain`), and leaf decay.

## 8. Approved R27 Verification & 5-Critic Scores
- **Assets:** `coastal_shrub.glb` (`805,588 B`, `2,650` tris / `_lod1` `49,828 B`, `339` tris), `coastal_fern.glb` (`623,260 B`, `2,149` tris / `_lod1` `29,068 B`, `245` tris), `coastal_hedgerow.glb` (`856,764 B`, `3,450` tris / `_lod1` `48,560 B`, `360` tris), `limestone_boulder.glb` (`1,082,420 B`, `1,846` tris / `_lod1` `29,796 B`, `184` tris).
- **Budgets:** `medium` `170/195` draws (`87.2%`), `470,758/650k` tris (`72.4%`), `295.02/360 MB`; `high` `206/240` (`85.8%`), `668,700/900k` (`74.3%`), `305.02/448 MB`; `mediumTwoCar` `180/195` (`92.3%`), `615,550/650k` (`94.7%`); `highTwoCar` `216/240` (`90.0%`), `852,300/900k` (`94.7%`); `p2p-05 overview` `192/195`, `623,111/650k` (`95.9%`).
- **5-Critic Panel (R27, `0` critical defects, all 30 dims `>= 8`):**
  - `visual-realism`: **PASS `8.17`** (`8, 8, 8, 8, 8, 9`)
  - `animation-vfx-feel`: **PASS `8.00`** (`8, 8, 8, 8, 8, 8`)
  - `gameplay-p2p-perf`: **PASS `8.30`** (`9, 8, 8, 9, 8, 8`)
  - `living-world-completeness`: **PASS `8.33`** (`8, 8, 9, 8, 8, 9`)
  - `architecture-reuse`: **PASS `8.50`** (`8, 8, 8, 9, 9, 9`)
