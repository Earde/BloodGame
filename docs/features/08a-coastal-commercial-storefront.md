# Feature Spec: 2-Story Enterable Coastal Commercial Storefront ("PALM SURF & ESPRESSO")

- **Slug:** `08a-coastal-commercial-storefront`
- **Status:** `Approved (8.07/10 — 5/5 PASS)`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (8-Stage Loop v6.1)
- **Archetype(s):** `architecture-interior`
- **Parent Feature:** `F08-modular-architectural-variety` (under `E01-visual-realism-overhaul`)
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md)):**
  - `[x]` Stage 0 Recursive DAG Expansion (`F08` -> `F08a`, `F08b`, `F08c`) + `pickNextAction` dependency ordering
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 Assets & 8-Tile Turntable Critic (`coastal_shop.glb`, `coastal_shop_door.glb` + `coastal_shop_lod1.glb`)
  - `[x]` Stage 3A Wave A Blood Sim (`sim/game/slices/skyline/` shop extension + `spatial_tests.blood`) & Tier 2 ABI
  - `[x]` Stage 3B Parallel Craft (`web/src/slices/skyline/`, Audio surf jukebox + marquee shatter, Scenario `08`, P2P Phase 1I) + Pre-Critic
  - `[x]` Stage 4 `verify.ps1` (14 steps) -> Stage 5 Flat 5-Critic Panel (`8.07/10`, 5/5 PASS) -> Stage 6 `L0->L3` Polish (R1–R2) -> Stage 7 Meta-Retrospective

## 1. Player Fantasy & Goal
Break up the repetitive row of 10 identical 3-story `deco_hotel` silhouettes along Vice Coast Boulevard with a **2-story Mediterranean-Deco Coastal Commercial Storefront ("PALM SURF & ESPRESSO")** featuring scalloped terracotta-and-cream striped awnings, chamfered arches, recessed warm display windows, rooftop HVAC equipment, and a coral/cyan neon marquee sign. Three cloned hotel slots (`z = -40.0`, hero enterable `z = 10.5`, `z = 62.5`) swap to this distinct lower silhouette — and players can **walk directly off the west sidewalk through an opened planter plaza gap, open the hinged brass-and-glass double doors, step onto the speckled terrazzo interior floor, rob the retro espresso cash register (`+$180`, wanted `+1`), toggle the glowing vintage surf jukebox (live Web Audio surf synth loop), and shoot/shatter the exterior neon marquee sign (22s repair cycle)**.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible`, `DestructibleConfig`, `Interactable`, `Aabb2`, `Circle2`, `Ray2`, `push_out_aabb`, `ray_vs_circle`, `FloatCursor`, `push_instance`, `variant_tint`, `night_factor`.
  - `web/src/engine/`: `extractGltfPoolsPreserveMaps`, `extractLod1PoolsSharingMaterials`, `disposeGltfGeometriesOnly`, `createMeshPool`, `composeInstanceMatrix`, `flushMeshPools`, `applyWorldWeatheringPatch`, `AudioSynthBase`.
  - `assets/scripts/lib/`: `blender_utils.py` (`bake_ao_cavity_height_vcol`, `apply_bevel_and_weighted_normals`, `reground_z0`, `export_glb`, `export_lod1_glb`, `drop_unused_images`), `arm_materials.py` (`make_arm_pbr_mat`, `clamp_dielectric_srgb`, `clamp_nor_gl`, `pack_jpeg_image`, `soften_vcol`), `texture_utils.py` (`load_image_np`, `hex_rgb_srgb`, `height_to_normal`).
- **Disjoint slice dirs & owners:**
  - `assets/scripts/slices/skyline/` (`coastal_shop.py`, `coastal_shop_interior.py`, `coastal_shop_materials.py`, `coastal_shop_door.py` — clean new modules alongside `deco_hotel.py`)
  - `sim/game/slices/skyline/` (extend `skyline.blood` / or sibling `shop.blood` so SLOC stays well under `450`!)
  - `web/src/slices/skyline/` (`shop.ts`, `audio.ts` extension — keeping `skyline.ts` `< 430` SLOC)
- **1-line root registrations (`D0` only):** `sim/game/world/{abi,actors,emit,snapshot,world,world_tests}.blood`, `sim/game/ffi/wasm_exports.blood`, `web/src/slices/world-abi.ts`, `web/src/app/{hud,bootstrap,debug-api,world-events}.ts`, `assets/scripts/build_all_assets.py`.
- **Anti-slop compliance:** Zero `DodecahedronGeometry`, zero `IcosahedronGeometry`, zero Canvas-2D cross-cards (`checkNoProceduralFoliageOrRockSlop` green).

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Palette slice (`assets/material-palette.json`):** dielectric **sRGB `[38, 230]`**, `shop_stucco_cream` (`#e2d6c2`), `shop_stucco_peach` (`#dca98d`), `shop_awning_terracotta` (`#c85a3e`), `shop_trim_teal` (`#2e8c84`), `shop_terrazzo_floor` (`#c9b89c`), `shop_brass_frame` (`#c49a4c`), `shop_neon_coral` (`#ff5c8a`), `shop_neon_cyan` (`#28e8e0`).
- **Hero illumination & Vista Closure:** Golden-hour sun (`17.6h`) rakes across the stepped Mediterranean-Deco parapet, scalloped awnings, and recessed terrazzo interior. At night (`02:00h`), the neon marquee glows warm coral/cyan while interior pendant/jukebox glow draws players inside without adding ANY new `PointLight` (`localLights` stays **`medium: 4/4`, `high: 6/6`**!).
- **Material Budget (`6` meshes / `5` base PBR textures on `coastal_shop.glb` — `shop_jukebox_glow` shares `shop_interior_glow_pbr` for 0 extra VRAM):**
  1. `shop_walls_awning_pbr` (1024×512 JPEG atlas: cream/peach stucco from `white_stucco_02` + `coral_fort_wall_01`, speckled terrazzo floor from `terrazzo_tiles`, walnut wood, stone plinth)
  2. `shop_trim_glass_pbr` (striped terracotta/cream awning, teal coping, brushed brass mullions/register, galvanized louvered HVAC)
  3. `shop_glass_mat` (translucent reflective ground-floor glazing `alpha=0.28` revealing walk-in interior!)
  4. `shop_neon_marquee_pbr` (separable SDF `"PALM SURF & ESPRESSO"` dual-tone coral/cyan marquee for bullet shatter)
  5. `shop_interior_glow_pbr` (warm amber 2nd-story windows w/ blinds, wall sconces, interior pendants, chalkboard & 3 distinct retro surf posters)
  6. `shop_jukebox_glow_pbr` (isolated vintage neon Wurlitzer arch & bubble tubes sharing `shop_interior_glow_pbr`)
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Street 3/4 establishing across boulevard toward `(-33.75, 10.5)` | 2-story stepped terracotta storefront between 3-story pastel hotels | Golden hour + awnings + plaza |
  | `02-closeup-detail` | Tight eye-level looking straight through open brass/glass doors | Terrazzo floor, espresso counter, register, glowing jukebox | Active door open + rob/jukebox FX |
  | `03-overview` | Elevated Ocean Drive overview | Alternating 2-story storefronts vs 3-story hotels (broken skyline) | Zero cloned silhouette row |
- **Collider-to-GLB & Clearance Table (1:1 parity, clears road `[-9.0, 9.0]`, buildings & boulevard props):**
  | Entity / Asset | Blood AABB / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `coastal_shop.glb` (hero `z=10.5`, vista `z=-40.0, 62.5`) | `(-33.75, 10.5)`, `X[-38.23..-30.31]`, `Z[4.8..16.2]` (`hx=3.96, hz=5.70`) | `9.84×8.80×11.80 m`, `minY = 0.0` | Clears `ATM (-23.2, 16.0)` by `7.11m` X; clears `billboard 1 (-27.5, 22.0)` by `5.8m` Z; clears `lockup (-15.5, 18.0)` by `12.4m` X | `[x] 1:1` |
  | `coastal_shop_door.glb` (hinged double leaves) | Pivot at doorway jamb `x=-30.31, z=9.6..11.4` (`1.8m` wide) | `0.06×2.36×0.88 m` per leaf, `minY = 0.0` | Open arc clears counter & sidewalk; emitted on all 3 shop slots at `y=0.035m` | `[x] 1:1` |
  | Planter gap (`idx 11`, `z=12.0`) | Skip planter wall at `idx 11` (`z=8.0..16.0`) | `8.0 m` open pedestrian plaza | Direct walk-in path from west sidewalk (`CHAR_MIN_X` extended smoothly to `-37.1` strictly when `z in [6.4..14.6]`!) | `[x] 1:1` |
  | Counter + Register + Jukebox | Interior AABB inside `x in [-37.5..-30.6], z in [6.2..14.8]` | Merged into `coastal_shop.glb` (zero extra draws!) | Navigable corridor `>= 1.8m` around counter | `[x] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs`):**
  | Asset / PBR | Source URL | License | Target File | Notes |
  | --- | --- | --- | --- | --- |
  | `white_stucco_02` | https://polyhaven.com/a/white_stucco_02 | `CC0-1.0` | `assets/sources/textures/white_stucco_02` | Reused cream/peach weathered stucco |
  | `coral_fort_wall_01` | https://polyhaven.com/a/coral_fort_wall_01 | `CC0-1.0` | `assets/sources/textures/coral_fort_wall_01` | Reused terracotta-stone plinth & masonry |
  | `terrazzo_tiles` | https://polyhaven.com/a/terrazzo_tiles | `CC0-1.0` | `assets/sources/textures/terrazzo_tiles` | Authentic Miami speckled terrazzo interior floor |
  | `terracotta_floor_tiles` | https://polyhaven.com/a/terracotta_floor_tiles | `CC0-1.0` | `assets/sources/textures/terracotta_floor_tiles` | Pedestrian plaza & awning warm terracotta detail |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:**
  - **Double Doors:** `CLOSED -> OPENING -> OPEN -> CLOSING -> CLOSED` (`E` toggle, smooth ease swing, hinged glass/brass).
  - **Cash Register:** `READY -> LOOTED (+$180, wanted +1, alarm chime) -> COOLDOWN (28s) -> READY`.
  - **Vintage Surf Jukebox:** `IDLE <-> PLAYING` (`E` toggle; upbeat deterministic Web Audio surf synth loop + pulsed neon emissive accent).
  - **Neon Marquee Sign:** `INTACT (25 HP) -> FALLING/SHATTER -> BROKEN (dark tint + sparks) -> REPAIRING (22s hold + 1.4s ease) -> INTACT`.
- **`WorldClock` reactivity:** Exterior neon marquee & warm shopfront display windows turn OFF in bright daylight (`emissiveIntensity = 0.0`) and ramp brightly into selective AgX bloom (`2.10`) at Dusk/Night.
- **Unique identity / zero fake shells:** Hero shop (`z=10.5`) is 100% walk-in enterable with real recessed glass, interior walls, espresso counter, register, and jukebox; vista slots (`z=-40.0, 62.5`) swap seamlessly to the distinct 2-story silhouette with per-slot pastel tint variation.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state (`@budget(max_heap_allocs: 0)`):** Extend `SkylineState` (or add sibling `sim/game/slices/skyline/shop.blood`) with:
  - `shop_door: sim.core.Interactable` (swing progress `0..1`)
  - `shop_register: sim.core.Interactable` (`+$180`, wanted `+1`, `28s` cooldown)
  - `shop_jukebox: sim.core.Interactable` (`playing: bool`)
  - `shop_marquee: sim.core.Destructible` (`25 HP`, `22s` hold, `1.4s` repair)
  - `sfx_shop_door_seq`, `sfx_shop_register_seq`, `sfx_shop_jukebox_seq`, `sfx_shop_marquee_shatter_seq`
- **Tier 2 ABI (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):**
  - `MESH_COASTAL_SHOP = 82`, `MESH_COASTAL_SHOP_DOOR = 84`
  - `PROMPT_SHOP_DOOR = 13`, `PROMPT_SHOP_REGISTER = 14`, `PROMPT_SHOP_JUKEBOX = 15` (add matching keys in `web/src/app/hud.ts` `PROMPT_LABELS` so `promptParity` passes `15/15`!)
  - Telemetry & snapshot extensions placed cleanly at the end of `TELEMETRY_FLOATS` (`94 -> 102`) and `SNAPSHOT_FLOATS` (`500 -> 512`, bump `SNAPSHOT_MAGIC` `1349.0 -> 1350.0`!).
- **Zero new PointLights:** Uses baked warm display window emissives + neon marquee + interior jukebox glow (`localLights` stays **`medium: 4/4`, `high: 6/6`**).
- **Overview Draw-Call Hygiene (`p2p-05 overview <= 190/195`):**
  - Replacing 3 of 10 `deco_hotel` slots keeps `deco_hotel` instanced; `coastal_shop.glb` uses `6` meshes (`5` base textures) with isolated `shop_jukebox_glow` omitted from LOD1.
  - Pinning `coastal_shop` vista slots (`z=-40.0, 62.5`) directly to exterior-only `coastal_shop_lod1.glb` (`4` meshes, closed-door proxy) on `medium` restores overview draw headroom (`<= 188/195` draws).
- **Asset Compression (R27 Lesson Applied Day 1):** Pack JPEG `diff`/`nor_gl` + 256px `ARM` (`coastal_shop.glb ~1.07 MB`, `<= 1.2 MB`) and export lean spike-free exterior-only `coastal_shop_lod1.glb` (`~295 KB`, `16×16` stubs, no destructive decimation).
- **Web Audio (`web/src/slices/skyline/audio.ts`):** crisp glass/brass door chime, retro cash-register *ka-ching* bell, toggleable rhythmic surf-guitar/organ synth loop when jukebox is ON, neon buzz shatter on marquee destruction.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `medium <= 195 draws / 650k tris / 360 MB VRAM`, `high <= 240 draws / 900k tris / 448 MB VRAM`.
- **Target deltas:** `+3..5` hero draws, `p2p-05 overview <= 190–194/195`, `highTwoCar < 860k/900k`, `sim.wasm < 250 KiB` (`49%` of `512 KiB`), `coastal_shop.glb <= 1.2 MB`, `coastal_shop_lod1.glb <= 320 KB` (actual `294.7 KB` / `287.8 KiB`).

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/skyline/skyline_tests.blood` (door open/close, interior corridor entry + push-out, register rob/wanted/cooldown, jukebox toggle, marquee shatter/22s repair, snapshot round-trip + validation) + `sim/game/world/spatial_tests.blood` (shop clearance vs ATM/billboard/lockup/hotels/planters).
- **Scenario:** `web/tests/scenarios/08-coastal-commercial-storefront.mjs` (`01..03.png`, `05-night-hero.png`, 8-frame `04-filmstrip.png`, `assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors).
- **P2P:** `web/tests/lib/p2p-phase1i.mjs` wired into `web/tests/verify-p2p.mjs` verifying door/register/jukebox/marquee sync & audio parity.
- **Stage 5/6/7:** Fresh 5-Critic Panel (`>= 8.0`, min dim `>= 7`, `criticalDefects: []`) + Stage 7 retrospective before advancing to `F08b`.
