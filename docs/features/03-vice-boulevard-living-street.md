# Feature Spec: Vice Coast Living Boulevard

- **Slug:** `03-vice-boulevard-living-street`
- **Status:** `In Critic Review`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.2)
- **Archetype(s):** `world-prop-env`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 Assets & 8-Tile Turntable Critic (`streetlamp.glb`, `fire_hydrant.glb` split body/bonnet, `palm_tree.glb`, `seawall_segment.glb`, `deco_pavilion.glb`, `coastal_bench.glb`, `coastal_bollard.glb`, plus `L0` fixes on `stash_house.glb` & `protagonist.glb`)
  - `[x]` Stage 3A Wave A Sim/P2P (`sim/game/slices/boulevard/{boulevard,furniture}.blood`) + Atmosphere/Sky/VFX Lock
  - `[x]` Stage 3B Parallel Craft Leads (frozen baseline) + `D0` root wiring + Scenario/P2P + LookDev Pre-Checks
  - `[x]` Stage 4 `verify.ps1` (14 steps) -> `[ ]` Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
Transform the proving-ground asphalt slab into an unmistakable **GTA 6 Vice Coast golden-hour boulevard** where every street prop lives and reacts:
- Walk or drive past **VICE LOCKUP 04** seated cleanly on a sunlit coastal concrete sidewalk apron flanked by chamfered curbs, Art Deco **streetlamps**, cast-iron **fire hydrants**, swaying **palm trees**, and a coral-stone **oceanfront seawall** closing the horizon into stylized surf.
- Shoot, crowbar, or ram **streetlamps** — they topple away with spark bursts and **instantaneously kill both their emissive bulb, `PointLight`, and `GroundLightPool` on the same frame**, then auto-repair back upright after `18 s`.
- Shoot, crowbar, or ram **fire hydrants** — the bonnet shears off and a **pressurized water geyser erupts** (Blood-driven particle ring buffer stepped on both Host and Client for P2P decay parity), splashing on-foot characters upward/outward until the hydrant repairs.
- Simultaneously close all remaining `02-interactions-inventory-breach` C1 Visual Director defects (`L0` warm concrete plinth & two-hand weapon grip, `L1` gentle vertex AO & non-donut smoke & clearer lockup glass, `L2` ruby AgX LED bloom & crisp night stars, `L3` unobstructed scenario framing).

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible` (`INTACT -> FALLING -> BROKEN -> REPAIRING`), `EntityIdentity` (`variant_scale`, `variant_yaw_offset`, `variant_tint`), `WorldClock`/`night_factor`, `Rng`, `Ray2`, `ray_vs_circle`, `push_out_circle`, `FloatCursor`, `push_instance`, `clamp_f32`, `ease_in_quad`, `ease_out_cubic`, `wrap_angle`.
  - `web/src/engine/`: `pool.ts` (`extractGltfPools`, `createMeshPool`, `composeInstanceMatrix`, `flushMeshPools`), `materials.ts` (`loadPbrSet`), `surface-patches.ts` (`applyWorldWeatheringPatch`, `applyStylizedFoliagePatch`), `local-lights.ts` (`createLocalLightManager`, `createGroundLightPool`), `vfx-atlas.ts`, `audio-synth.ts` (`AudioSynthBase`), `sky.ts`, `water.ts`, `slice.ts`.
  - `assets/scripts/lib/`: `blender_utils.py` (`apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `apply_box_uv`, `reground_z0`, `export_glb`), `pbr_materials.py` (`wire_gltf_occlusion`, `make_emissive_mat`, `make_tinted_glass_mat`), `texture_utils.py`.
- **Disjoint slice dirs & owners:** `sim/game/slices/boulevard/` · `assets/scripts/slices/boulevard/` · `web/src/slices/boulevard/`
- **1-line root registrations (`D0` only):** `sim/game/world/world.blood` · `web/src/app/bootstrap.ts` · `assets/scripts/build_all_assets.py`

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
*(Populated/verified in Stage 1 by `D1` Art Direction & Sourcing Planner.)*
- **Concept Keyframes (`refs/`):** [ref-hero.jpg](03-vice-boulevard-living-street/refs/ref-hero.jpg) · [ref-detail.jpg](03-vice-boulevard-living-street/refs/ref-detail.jpg) · [ref-overview.jpg](03-vice-boulevard-living-street/refs/ref-overview.jpg) (Tier 2 bar alongside Tier 1 [ref-01..03](../references/ref-01-hero-3quarter.jpg)).
- **Palette slice (`assets/material-palette.json`):** `boulevard_*` swatches (`sidewalk_concrete`, `curb_stone`, `seawall_coral_stone`, `seawall_cream_stucco`, `streetlamp_teal`, `streetlamp_bronze`, `streetlamp_globe`, `hydrant_crimson`, `palm_bark`, `palm_frond`), dielectric **sRGB `[38, 230]`**, roughness bands (`matte [0.75, 0.92]`, `satin [0.38, 0.55]`, `metal [0.18, 0.35]`), bevel radii, `256 px/m` texel density.
- **Hero illumination & Vista Closure:** Golden-hour sun `(0.76, 0.26, -0.58)` (`heroShadowBuried: false`). West sidewalk/apron (`x in [-24.5, -9.2]`) flush at `y = 0.012 m`, East oceanfront promenade (`x in [+9.2, +25.2]`) flush at `y = 0.012 m`, continuous East Art Deco seawall balustrade (`seawall_segment.glb` at `x = +25.8`) closing the promenade edge cleanly into stylized beach/surf + distant fog-blended barrier-island silhouette (`z = -350`). Zero fake close buildings; draw budget kept lean (`<= 4` material groups per prop GLB, pooled via `InstancedMesh`).
- **Tint, glazing & ORM:** Warm concrete plinth (`#8e8a82`) on `stash_house.glb`, `aoStrength: 0.38` (zero cel-outline creases), pure saturated `#ff1212` LED at `3.8` (`toneMapped: false`), off-center fBm drift smoke (zero donut rings), crisp `1-2px` DPR-aware night pinpoint stars.
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Concept Ref | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | [ref-hero.jpg](03-vice-boulevard-living-street/refs/ref-hero.jpg) | Primary 3/4 golden-hour establishing | Boulevard, Ferrari, protagonist, lockup on concrete apron, lamps, hydrant, palms | Golden Hour `17.6h` |
  | `02-closeup-detail` | [ref-detail.jpg](03-vice-boulevard-living-street/refs/ref-detail.jpg) | Curb/prop close-up (distinct from Shot 1) | Art Deco streetlamp base, cast-iron hydrant, chamfered curb, concrete apron texture | Active State |
  | `03-overview` | [ref-overview.jpg](03-vice-boulevard-living-street/refs/ref-overview.jpg) | Elevated coastal overview | Boulevard lanes, crosswalk, seawall, palms, ocean horizon closure | Golden Hour `17.6h` |
- **Collider-to-GLB & Clearance Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  | Entity / Asset | Blood Position / Radius | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `streetlamp.glb` (×8) | `x = ±10.6, z = -48,-18,+10,+34`, `r = 0.24 m` | `minY = 0.0, h = 4.75 m, 2,371 tris` | `>= 2.6 m` from lockup doorway & lanes | `[x] 1:1` |
  | `fire_hydrant.glb` (×4) | `x = ±9.65, z = -24,+25`, `r = 0.26 m` | `minY = 0.0, h = 0.84 m, 2,470 tris` (`body` + breakaway `bonnet`) | `>= 0.45 m` from curb & car spawn | `[x] 1:1` |
  | `palm_tree.glb` (×14) | West backline `x = -21.5`, East promenade `x = +13.0`, `r = 0.38 m` | `minY = 0.0, h = 9.34 m, 2,384 tris` | Outside lockup `[-17.8..-13.2, 15.5..20.5]` & drive lanes | `[x] 1:1` |
  | `seawall_segment.glb` (×24) | East oceanfront `x = +25.2, z = -92..+92` (24 × 8m) | `minY = 0.0, w = 8.0 m, h = 1.24 m, 676 tris` | Oceanfront closure (zero floating pier) | `[x] 1:1` |
  | `deco_pavilion.glb` (×3) | `(-16.5,-10)`, `(-16.5,42)`, `(+18.2,4)`, 4 corner pillars `(±2.45,±1.65), r = 0.26 m` | `minY = 0.0, 6.01×3.96×4.41 m, 3,704 tris` | 100% open-air walkthrough (`>= 2.7 m` center clear) | `[x] 1:1` |
  | `coastal_bench.glb` (×6) | West `x = -12.6, z = 2,30,-32`; East `x = +15.8, z = 22,-12,-38`, `r = 0.55 m` | `minY = 0.0, 1.85×0.84×0.68 m, 856 tris` | Destructible/repairable | `[x] 1:1` |
  | `coastal_bollard.glb` (×10) | West/East curb `x = ±9.65, z = 8.2,15.8,30.5/29,-4,-36`, `r = 0.16 m` | `minY = 0.0, 0.272×0.92×0.272 m, 492 tris` | Destructible/repairable | `[x] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs --query "<query>"`):**
  | Target Asset / Surface | Source ID (`type`) | License | Downloads | Poly Haven URL | Intended Use |
  | --- | --- | --- | --- | --- | --- |
  | `streetlamp.glb` (primary) | `street_lamp_01` (`models`) | `CC0-1.0` | `35,986` | https://polyhaven.com/a/street_lamp_01 | Sculpted streetlamp base/pole normalized to Art Deco teal/bronze + frosted globe |
  | `streetlamp.glb` (alt) | `street_lamp_02` (`models`) | `CC0-1.0` | `19,976` | https://polyhaven.com/a/street_lamp_02 | Alternate streetlamp silhouette candidate |
  | `fire_hydrant.glb` | `fire_hydrant` (`models`) | `CC0-1.0` | `12,725` | https://polyhaven.com/a/fire_hydrant | Cast-iron municipal fire hydrant normalized to crimson painted steel |
  | Sidewalk / Apron PBR (primary) | `concrete_tiles_02` (`textures`) | `CC0-1.0` | `22,540` | https://polyhaven.com/a/concrete_tiles_02 | Tiled outdoor concrete sidewalk/apron (`Diffuse`, `nor_gl`, `arm`, `1k`) |
  | Sidewalk / Apron PBR (alt) | `concrete_pavement_02` (`textures`) | `CC0-1.0` | `26,947` | https://polyhaven.com/a/concrete_pavement_02 | Urban walkway concrete pavement option (`1k`) |
  | Seawall Coral-Stone PBR | `coral_fort_wall_01` (`textures`) | `CC0-1.0` | `39,779` | https://polyhaven.com/a/coral_fort_wall_01 | Weathered coastal coral-stone seawall/balustrade base (`1k`) |
  | Seawall Cream Stucco PBR | `white_stucco_02` (`textures`) | `CC0-1.0` | `15,932` | https://polyhaven.com/a/white_stucco_02 | Exterior architectural stucco cap/pilasters tinted to `#d8cbb8` (`1k`) |
  | Palm Trunk Bark PBR (primary) | `palm_tree_bark` (`textures`) | `CC0-1.0` | `41,783` | https://polyhaven.com/a/palm_tree_bark | Seaside tropical palm trunk bark (`1k`); alt `palm_bark` (`4,326`) |
  | Palm Frond / Seawall Mesh | *(No CC0 palm tree / balustrade model on Poly Haven)* | — | — | — | Author clean curved trunk + dome-normal frond cards using `palm_tree_bark` + `boulevard_palm_frond` swatch; author beveled Art Deco seawall balustrade using `coral_fort_wall_01` + `white_stucco_02` |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:** Streetlamps & hydrants run `INTACT -> FALLING (0.85s) -> BROKEN (18.0s) -> REPAIRING (1.4s) -> INTACT`.
- **`WorldClock` reactivity:** Streetlamp `FLAG_EMISSIVE` + `PointLight` + `GroundLightPool` auto-ON when `night_factor > 0.25`, auto-OFF in daylight; instantaneously cut when lamp leaves `DESTRUCT_INTACT`.
- **Player interactions:** Pistol/Rifle `ray_vs_circle`, Crowbar melee, Ferrari high-speed ram (`abs(speed) > 5.0 m/s`), on-foot water geyser splash nudge.
- **Recovery:** Automatic timed repair (`18.0 s`) stops hydrant spray (`active_spray_count -> 0`) and restores intact lamp emissive at night.
- **Unique identity / zero fake shells:** `EntityIdentity` drives deterministic palm scale/yaw/tint and subtle lamp/hydrant weathering; zero fake close buildings.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state & edge cases (`@budget(max_heap_allocs: 0)`):** `LAMP_COUNT = 8`, `HYDRANT_COUNT = 4`, `PALM_COUNT = 14`, `PAVILION_COUNT = 3`, `BENCH_COUNT = 6`, `BOLLARD_COUNT = 10`, `SPRAY_CAP = 64` ring buffer stepped in both `step_world` and `apply_snapshot`.
- **Tier 2 ABI changes (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts` + `wasm_exports.blood` smoke arrays):**
  - `MESH_SIDEWALK = 24.0`, `MESH_STREETLAMP = 26.0`, `MESH_HYDRANT = 28.0`, `MESH_PALM = 30.0`, `MESH_SEAWALL = 32.0`, `MESH_WATER_SPRAY = 34.0`, `MESH_PAVILION = 36.0`, `MESH_BENCH = 38.0`, `MESH_BOLLARD = 40.0`.
  - `TELEMETRY_FLOATS = 62` (`[54..61]`: `broken_lamp_count`, `broken_hydrant_count`, `active_spray_count`, `sfx_lamp_break_seq`, `sfx_hydrant_burst_seq`, `sfx_prop_repair_seq`, `broken_furniture_count`, `sfx_furniture_break_seq`).
  - `SNAPSHOT_MAGIC = 1345.0`, `SNAPSHOT_BOULEVARD_OFFSET = 244`, `SNAPSHOT_FLOATS = 340` (`96` boulevard + furniture floats).
- **P2P sync:** Host authority, snapshot sync, reliable control events (`lamp_break`, `hydrant_burst`, `prop_repair`, `furniture_break`) routed to `BoulevardAudio` with zero double-SFX on Client, client spray particle decay parity.
- **Audio (`web/src/slices/boulevard/audio.ts`):** `lampBreak` (glass shatter + clang + buzz), `hydrantBurst` (pressurized water rush + iron clunk), `propRepair` (mechanical chime), `furnitureBreak` (wood splinter + bronze clang).

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Actual measured preset budgets (`web/test-artifacts/lookdev/metrics.json` + `p2p-telemetry.json`):**
  - `streetlamp.glb` (`2,371` × 8 = `19.0k`), `fire_hydrant.glb` (`2,470` × 4 = `9.9k`), `palm_tree.glb` (`2,384` × 14 sim + 14/32 non-shadow-casting hillside grove), `seawall_segment.glb` (`676` × 24 = `16.2k`), `deco_pavilion.glb` (`3,656` × 3 = `11.0k`), `coastal_bench.glb` (`856` × 6 = `5.1k`), `coastal_bollard.glb` (`492` × 10 = `4.9k`).
  - Measured totals: `low 66 / 213,045 / 182.79 MB`, **`lowTwoCar 72 / 292,032 / 182.79 MB`**, `medium 162 / 550,126 / 219.92 MB`, **`mediumTwoCar 180 / 707,063 / 219.92 MB`**, `high 224 / 842,916 / 270.47 MB`, **`p2p-05-host-overview 192 / 733,253 / 219.92 MB`**.
- **Hard caps:** `low <= 120 / 300k / 256 MB`, `medium <= 200 / 750k / 384 MB`, `high <= 280 / 1.5M / 512 MB`, `sim.wasm < 512 KiB`, asset `<= 8 MB`, prod SLOC `<= 450`, roots `<= 300`, Blood `cc <= 30`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/boulevard/boulevard_tests.blood`.
- **Scenarios:** `00-core-sandbox.mjs`, `02-interactions-inventory-breach.mjs` (framing fixes), `03-vice-boulevard-living-street.mjs` (6-frame filmstrip: Day -> Night lamps ON -> Shoot lamp -> Burst hydrant -> Ram lamp -> Repair cycle).
- **Two-phase P2P (`web/tests/verify-p2p.mjs`):** Phase 1A/1B `zeroAccidentalDriftBreaks`, Phase 1C lockup, Phase 1D boulevard lamp/hydrant sync + client spray decay.
- **Stage 6 Polish Tags:** `L0` (Blender `.py`) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
