# Feature Spec: Vice Coast Art Deco Skyline Strip

- **Slug:** `05-vice-art-deco-skyline`
- **Status:** `Escalated (Stage 6 3/3 Rounds — C2 8.33 PASS, C3 8.17 PASS, C4 8.00 PASS, C1 7.50 FAIL; verify.ps1 14/14 GREEN)`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.4)
- **Archetype(s):** `world-prop-env`, `architecture-interior`, `gameplay-system-ui-audio`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table complete
  - `[x]` Stage 2 Assets & 8-Tile Turntable Critic (6/6 PASS: `hotel_atm 8.8`, `deco_hotel 8.6`, `fuel_store 8.5`, `neon_billboard 8.2`, `deco_tower 8.1`, `deco_planter_wall 8.0`)
  - `[x]` Stage 3A Wave A Sim/P2P (`72/72` Blood tests, `sim.wasm` `180.4 KiB`) + Lighting/Calibration/Clay Lock
  - `[x]` Stage 3B Parallel Craft Leads + Unified LookDev Pre-Critic (`8.27/10 PASS`, `0` criticals) + Scenario `05` & P2P Phase 1F
  - `[x]` Stage 4 `verify.ps1` (14/14 steps GREEN, `exit 0`) -> `[x]` Stage 5/6 Quad Critics (3/3 rounds — **3/4 PASS**: `C2 8.33`, `C3 8.17`, `C4 8.00`; `C1 7.50` w/ 2 residual items: emerald hillside haze & HDR shatter spark visibility in `05/04` Frame 3)

## 1. Player Fantasy & Goal
Close the West horizon of the Vice Coast boulevard behind the sidewalk (`x ∈ [-46, -27]`) with an unmistakable sunlit Miami/Vice Coast **Art Deco boutique skyline** — eliminating open empty terrain while staying crisp, colorful, and interactive at 60 FPS with **0 extra `LocalLightManager` PointLights**:
- Cruise past **3-story pastel coral, seafoam mint, and warm cream Art Deco boutique hotels** backed by **5-story stepped coastal towers**, terraced behind **limestone tropical planters** along `x = -25.8`.
- See `WorldClock`-reactive **midnight-blue parallax glazing** and rooftop **"VICE COAST" neon billboards** stay cleanly OFF (`0.0`) during sunlit day, then bloom coral, cyan, and warm hotel-room tungsten across dusk and night.
- **Shoot or crowbar the rooftop/roadside billboard floodlights** to spark and black them out (auto-repairing after `20.0 s` via `sim.core.Destructible`).
- Walk up to the **street-side Hotel ATM / valet kiosk** at `(-23.2, 16.0)` and press **`E` (`PROMPT_ATM = 11`)** to **hack it for `+$250` cash**, triggering **`1★` wanted heat** and a **`25.0 s` cooldown & heat decay**.

> **Zero Fake Buildings Note (Vista-Only Backdrop vs Interactive Foreground):**
> Boulevard hotels and towers in `x ∈ [-46, -27]` are **exterior skyline vista blocks behind a continuous terraced limestone planter boundary (`x = -25.8`)**, not hollow enterable shells parked on the sidewalk. Their glazing uses recessed dark reflective glass (`#1b2a3c`) paired with `applyParallaxWindowPatch` for interior room depth, while every playable structure inside the sidewalk perimeter remains 100% enterable (`Vice Lockup 04`, `Vice Fuel 24/7`) or street-interactive (`Hotel ATM`, `neon_billboard` floodlights).

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible`, `Interactable`, `EntityIdentity`, `Aabb2`, `Circle2`, `Ray2`, `push_out_aabb`, `push_out_circle`, `ray_vs_circle`, `WorldClock`/`night_factor`, `Rng`, `FloatCursor`, `push_instance`.
  - `web/src/engine/`: `pool.ts` (`extractGltfPoolsPreserveMaps`, `composeInstanceMatrix`), `surface-patches.ts` (`applyParallaxWindowPatch`, `applyVertexAoWearPatch`, `applyStylizedFoliagePatch`), `materials.ts` (`applyFoliageWindPatch`, `applyMacroVariationPatch`), `shader-utils.ts` (`chainOnBeforeCompile`), `audio-synth.ts` (`AudioSynthBase`), `slice.ts` (`RenderSlice`).
  - `assets/scripts/lib/`: `blender_utils.py` (`apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `export_lod1_glb`, `downscale_scene_images`), `arm_materials.py` (`clamp_dielectric_srgb`, `pack_jpeg_image`, `make_arm_pbr_mat`), `pbr_materials.py` (`make_tinted_glass_mat`, `make_emissive_mat`, `wire_gltf_occlusion`), `texture_utils.py` (`fbm_tile`, `height_to_normal`).
- **Disjoint slice dirs & owners:** `sim/game/slices/skyline/` · `assets/scripts/slices/skyline/` · `web/src/slices/skyline/`
- **1-line root registrations (`D0` only):** `sim/game/world/world.blood` · `web/src/app/bootstrap.ts` · `assets/scripts/build_all_assets.py`
- **Zero new `LocalLightManager` PointLights:** Skyline emissives drive strictly via `FLAG_EMISSIVE` + `WorldClock` `night_factor` into AgX selective `Bloom` (`threshold = 2.10`) — keeping the existing multi-slice cap at `medium = 6`, `high = 10` (`boulevard` `3/7`, `interactions` `1/1`, `fuel` `2/2`, `skyline` `0/0`).

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Concept Keyframes (`refs/`):** [ref-hero.jpg](05-vice-art-deco-skyline/refs/ref-hero.jpg) · [ref-detail.jpg](05-vice-art-deco-skyline/refs/ref-detail.jpg) · [ref-overview.jpg](05-vice-art-deco-skyline/refs/ref-overview.jpg)
- **Global Craft Bar:** [ref-01-hero-3quarter.jpg](../../references/ref-01-hero-3quarter.jpg) · [ref-03-street-overview.jpg](../../references/ref-03-street-overview.jpg)
- **Palette slice (`assets/material-palette.json` — `skyline_*`):**
  - All opaque architectural dielectrics strictly in **sRGB `[38, 230]`**, **`256 px/m`** texel density, bevel radii `0.015–0.030 m`:
  - `skyline_coral_stucco` `#dfa090` (r `0.84`, m `0.0`) · `skyline_seafoam_mint` `#8ec4b8` (r `0.84`, m `0.0`) · `skyline_warm_cream` `#dfd4be` (r `0.85`, m `0.0`)
  - `skyline_terrazzo` `#b8b2a6` (r `0.56`, m `0.0`) · `skyline_limestone_planter` `#c8bca6` (r `0.88`, m `0.0`) · `skyline_tropical_foliage` `#467c46` (r `0.74`, m `0.0`)
  - `skyline_midnight_glass` `#1b2a3c` (r `0.05`, m `0.25`, `clearcoat: 1.0` — dark reflective recessed glazing matching `fuel_glass_storefront` `#182838` & `glass_tinted` `#141e2a`)
  - `skyline_brushed_brass` `#c8a664` (r `0.24`, m `0.90`) · `skyline_atm_chassis` `#384452` (r `0.42`, m `0.35`)
  - Emissives (`WorldClock` Day `0.0` -> Dusk/Night `1.0`): `skyline_neon_coral` `#ff7a6b` (`3.2`), `skyline_neon_cyan` `#4ae3dc` (`3.2`), `skyline_window_warm` `#ffd194` (`2.2`), `skyline_atm_screen` `#4be0c8` (`2.4`).
- **Hero Illumination & Vista Closure:**
  - Golden Hour `17.6h` key rakes East-facing stepped stucco facades (`heroShadowBuried: false`), casting crisp eyebrow-ledge and fin shadows onto pastel plaster.
  - West strip `x ∈ [-46, -27]` closes the landward horizon continuously behind the boulevard (`z ∈ [-84, +84]`), balancing the East seawall + stylized ocean closure.
- **Exact Spatial Layout & Clearances (verified vs live Blood code):**
  - **Boulevard West sidewalk edge:** `x ∈ [-24.50, -9.20]` (`boulevard.blood` center `-16.85`, width `15.3 m`).
  - **Vice Fuel 24/7 clear zone:** forecourt apron `x ∈ [-16.80, -8.85], z ∈ [-36.80, -23.20]`, store `x ∈ [-22.76, -17.14], z ∈ [-33.875, -26.195]`.
  - **Vice Lockup 04 clear zone:** actual `lockup.blood` bounds `x ∈ [-17.92, -13.08], z ∈ [15.38, 20.62]` (and skyline strip `x ∈ [-46, -27]` also clears the mid-strip reserve `z ∈ [-6.5, 6.5]`).
  - **West Pavilions & Palms:** Pavilions at `(-16.5, -10.0)` and `(-16.5, 42.0)`; West palms along `x = -21.5`.
  - **Skyline Hotel & Tower strip (`x ∈ [-46, -27]`):**
    - `deco_hotel.glb` (3-story, `12.0 m` Z × `9.5 m` X × `12.8 m` H, fronts at `x = -29.0`) along `z ∈ [-76, +76]` with `>= 2.0 m` stepped courtyard gaps between buildings.
    - `deco_tower.glb` (5-story, `14.0 m` Z × `11.0 m` X × `20.5 m` H, setback row centered `x = -40.5`, strictly within `x ∈ [-46, -35]`) staggered behind hotels to form a layered Art Deco coastal silhouette.
  - **Terraced limestone planters (`deco_planter_wall.glb`):** continuous segmented terrace wall along **`x = -25.8`** (`1.30 m` west of sidewalk edge `-24.50`), spanning `z ∈ [-80, +80]`.
  - **Neon Billboards (`neon_billboard.glb` ×2):** at **`(-27.5, -14.0)`** and **`(-27.5, 22.0)`** — cleanly west of the planters, clear of Vice Fuel (`z ∈ [-36.8, -23.2]`) and clear of Vice Lockup (`z ∈ [15.38, 20.62]`) / mid-strip (`z ∈ [-6.5, 6.5]`).
  - **Street-side Hotel ATM / Valet Kiosk (`hotel_atm.glb` ×1):** at **`(-23.2, 16.0)`** — seated flush on the West sidewalk (`5.28 m` west of Vice Lockup's west wall at `x = -17.92`, `1.30 m` east of the sidewalk edge `-24.50`, `>= 1.8 m` clear of West palms at `z = -6.0` and `28.0`).
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Low 3/4 from East boulevard looking NW | Pastel coral/mint/cream hotels + stepped towers + neon `"VICE COAST"` billboard + terraced planters | Golden Hour `17.6h` |
  | `02-closeup-detail` | Sidewalk detail angled onto `hotel_atm.glb` at `(-23.2, 16.0)` | Brushed brass trim, glowing cyan ATM screen (`PROMPT_ATM`), terrazzo plinth, planter foliage | Dusk/Night `20.2h` |
  | `03-overview` | Elevated wide coastal overview | Continuous West Art Deco skyline + planters + Vice Fuel + Vice Lockup + boulevard + ocean seawall | Golden Hour / Dusk |
- **Vista Closure & Collider-to-GLB Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  | Entity / Asset | Blood AABB / Pivot | GLB Budget (`minY`) | LOD1 Variant | Clearance | Parity |
  | --- | --- | --- | --- | --- | --- |
  | `deco_hotel.glb` | Vista block `x ∈ [-38.5, -29.0]` behind planter line | `<= 8,500 tris`, `minY = 0.0`, `<= 5 mats` | `deco_hotel_lod1.glb` (`ratio ~0.35`) | Behind `x = -25.8` boundary | `[ ] 1:1` |
  | `deco_tower.glb` | Setback vista `x ∈ [-46.0, -35.0]` | `<= 7,500 tris`, `minY = 0.0`, `<= 5 mats` | `deco_tower_lod1.glb` (`ratio ~0.35`) | Behind hotel row | `[ ] 1:1` |
  | `deco_planter_wall.glb` | Continuous boundary wall `x = -25.8` (`hx = 0.65`) | `<= 1,800 tris`, `minY = 0.0`, `<= 4 mats` | `deco_planter_wall_lod1.glb` (`ratio ~0.40`) | `1.30 m` clear of sidewalk edge | `[ ] 1:1` |
  | `neon_billboard.glb` (×2) | `(-27.5, -14.0)` & `(-27.5, 22.0)`, floodlight hit sphere `r = 0.9` | `<= 2,200 tris`, `minY = 0.0`, `<= 4 mats` | `neon_billboard_lod1.glb` (`ratio ~0.40`) | West of planter line | `[ ] 1:1` |
  | `hotel_atm.glb` (×1) | `(-23.2, 16.0)`, `hx = 0.55, hz = 0.48` | `<= 1,600 tris`, `minY = 0.0`, `<= 4 mats` | `hotel_atm_lod1.glb` (`ratio ~0.40`) | `>= 1.30 m` sidewalk, `5.28 m` W of Lockup | `[ ] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs --query "<q>"`):**
  | Target Surface / Prop | Poly Haven ID | Source URL | License | Target File / Reuse | Notes |
  | --- | --- | --- | --- | --- | --- |
  | Art Deco stucco / plaster | `white_stucco_02` | https://polyhaven.com/a/white_stucco_02 | `CC0-1.0` | Reuse via `arm_materials.py` tinted coral/mint/cream | Exterior coarse architectural skim-coat plaster; `15,932` downloads |
  | Weathered plaster detail | `patterned_plaster_wall` | https://polyhaven.com/a/patterned_plaster_wall | `CC0-1.0` | Optional band / relief texture (`<= 512 px` packed JPEG) | Subtle geometric plaster lines fit Art Deco bands |
  | Painted plaster reference | `red_plaster_weathered` | https://polyhaven.com/a/red_plaster_weathered | `CC0-1.0` | Secondary cavity/weathering reference | `63,010` downloads |
  | Terrazzo plinth & lobby | `terrazzo_tiles` | https://polyhaven.com/a/terrazzo_tiles | `CC0-1.0` | Procedural / unused in `assets/manifest.json` | Speckled decorative square terrazzo tiles; `10,790` downloads |
  | Mosaic terrazzo alt | `old_mosaic_floor` | https://polyhaven.com/a/old_mosaic_floor | `CC0-1.0` | Optional planter cap / step accent | Embedded stone chips, gritty coastal feel |
  | Tropical planter foliage | `potted_plant_01` / `potted_plant_02` | https://polyhaven.com/a/potted_plant_02 | `CC0-1.0` | Silhouette/leaf card reference for procedural planter fronds | `114,519` downloads; export trimmed cards (avoid high-poly pots) |
  | Palm trunk bark | `palm_tree_bark` | https://polyhaven.com/a/palm_tree_bark | `CC0-1.0` | Reuse for tall planter palms | Seaside palm bark; `41,783` downloads |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle (Billboard Floodlights ×2):** `INTACT -> BROKEN (20.0 s) -> REPAIRING (1.4 s) -> INTACT` using `sim.core.Destructible`. Shoot/crowbar/hit either floodlight bank -> spark burst + audio shatter + that billboard's neon/floodlight emissive cuts out -> auto-repairs after `20.0 s` and re-syncs to `WorldClock`.
- **Lifecycle (Hotel ATM ×1):** `IDLE -> COOLDOWN (25.0 s) -> IDLE` using `sim.core.Interactable`. Pressing `E` (`PROMPT_ATM = 11`) within `2.1 m` hacks the ATM: **`+$250` cash**, **`1★` wanted heat** (`heat_timer = 25.0 s` decay), alarm/chime SFX, cyan screen shifts to amber/warning during cooldown, restocks automatically after `25.0 s`.
- **`WorldClock` reactivity:**
  - **Day (`06:30–17:00`):** Neon billboards, floodlights, and hotel parallax room interiors **OFF (`0.0`)**; pastel stucco + brushed brass + dark midnight glass read cleanly in sun.
  - **Golden Hour (`17:00–18:20`):** Low warm sun grazes stepped facades; subtle late warm-up near `18:00`.
  - **Dusk / Night (`18:20–05:30`):** Warm hotel windows (`#ffd194`), coral/cyan `"VICE COAST"` neon signs (`FLAG_EMISSIVE`), and intact floodlights ramp to `1.0`, blooming selectively under `AgX` (`Bloom threshold = 2.10`).
- **Spatial Clearance Enforcement:** Automated cross-slice test in `sim/game/world/spatial_tests.blood` asserts zero overlap across boulevard props, Vice Fuel, Vice Lockup, planters, billboards, and Hotel ATM.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state (`@budget(max_heap_allocs: 0)`):** `sim/game/slices/skyline/skyline.blood` holds 2× billboard floodlight `Destructible`s, 1× ATM `Interactable`, hack count, and monotonic SFX seq counters. Zero per-tick heap allocations.
- **Tier 2 ABI extension (continuing directly from Feature 04 `TELEMETRY_FLOATS = 72`, `SNAPSHOT_FLOATS = 368`, `SNAPSHOT_MAGIC = 1346.0`):**
  - Mesh kinds (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):
    - `MESH_DECO_HOTEL = 52.0`
    - `MESH_DECO_TOWER = 54.0`
    - `MESH_DECO_PLANTER = 56.0`
    - `MESH_NEON_BILLBOARD = 58.0`
    - `MESH_HOTEL_ATM = 60.0`
  - Prompt tag (`sim/game/slices/skyline/skyline.blood` ↔ `web/src/app/hud.ts`):
    - `PROMPT_ATM = 11` (`'HACK HOTEL ATM (+$250)'`)
  - Telemetry extension (`TELEMETRY_FLOATS`: `72 -> 78`, `BASE_TELEMETRY_FLOATS` compatible):
    - `[72]`: `broken_billboard_light_count` (`0..2`)
    - `[73]`: `atm_cooldown_active` (`0/1`)
    - `[74]`: `atm_hack_count`
    - `[75]`: `sfx_billboard_shatter_seq`
    - `[76]`: `sfx_atm_hack_seq`
    - `[77]`: `sfx_skyline_repair_seq`
  - Snapshot extension (`SNAPSHOT_MAGIC`: `1346.0 -> 1347.0`, `SNAPSHOT_SKYLINE_OFFSET = 368`, `SNAPSHOT_FLOATS`: `368 -> 384`, `+16` floats):
    - `[368..373]`: 2× billboard floodlight `Destructible` (`state, hp, timer` each)
    - `[374..376]`: Hotel ATM `Interactable` (`state, timer, uses`)
    - `[377]`: `atm_hack_count`
    - `[378..380]`: `sfx_billboard_shatter_seq`, `sfx_atm_hack_seq`, `sfx_skyline_repair_seq`
    - `[381..383]`: spare zeroed floats
  - Sync `sim/game/ffi/wasm_exports.blood` smoke-test arrays to `78` / `384` in the same change.
- **P2P sync:** Host-authoritative state via snapshot floats + reliable `control` events (`billboard_shatter`, `atm_hack`, `skyline_repair`). Zero double-SFX on Client (`skipDiscreteEvents = true` in `updateFromTelemetry()`). ATM cash (`+$250`) and `wanted_level` (`1★`, `25 s` decay) integrate with the shared world wallet/heat state.
- **Audio (`web/src/slices/skyline/audio.ts`):** `billboardShatter` (glass pop + electric buzz), `atmHack` (keypad chirps + cash dispense), `skylineRepair` (soft power-on hum).

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Measured preset budgets (`lookdev/metrics.json` + `p2p-telemetry.json`, R4 verified):**
  - `low`: `104/120` draws (`86.7%`) / `190,618/300,000` tris (`63.5%`) / `211.00/256 MB` VRAM (`82.4%`)
  - `lowTwoCar`: `110/120` draws (`91.7%`) / **`236,867/300,000` tris (`79.0% < 85%`)** / `211.00/256 MB` VRAM (`82.4%`)
  - `medium`: `165/200` draws (`82.5%`) / `485,619/750,000` tris (`64.7%`) / `248.13/384 MB` VRAM (`64.6%`)
  - `mediumTwoCar`: `183/200` draws (`91.5%`) / `638,156/750,000` tris (`85.1%`) / `248.13/384 MB` VRAM (`64.6%`)
  - `high`: `234/280` draws (`83.6%`) / `836,961/1,500,000` tris (`55.8%`) / `298.68/512 MB` VRAM (`58.3%`)
  - `p2p-05-host-overview`: `195/200` draws (`97.5%`) / `647,399/750,000` tris (`86.3%`) / `248.13/384 MB` VRAM (`0` pos/yaw/clock errors)
- **Local lights delta:** **`+0` `LocalLightManager` PointLights** (multi-slice cap enforced by `verify-architecture.mjs`: `medium = 6/6`, `high = 10/10`).
- **LookDev uplift vs Feature 04:** `edgeDensityRatio` `0.6103 -> 0.8867` (`+45.3%`), `colorEntropyBits` `6.3443 -> 7.1586` (`+0.81 bits`), `aoAovValid: true` (`clippedWhiteRatio: 0.4109`).

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/skyline/skyline_tests.blood` (floodlight shoot/break/20 s auto-repair, ATM hack `+$250` + `1★` + 25 s cooldown, determinism, snapshot round-trip, 0 allocs) + `sim/game/world/spatial_tests.blood` (Boulevard ↔ Vice Fuel ↔ Vice Lockup ↔ Skyline clearance).
- **Architecture & Resource gates:** `npm --prefix web run verify:arch` (incl. Loop v5.4 multi-slice `createLocalLightManager` cap check), `node web/tests/verify-assets.mjs`, `node web/tests/verify-resources.mjs`.
- **Scenario (`web/tests/scenarios/05-vice-art-deco-skyline.mjs`):** `01..03.png`, 6-frame `04-filmstrip.png` (`48px` footer) showing Day -> Night neon/window ramp, floodlight shatter & repair, ATM hack (`+$250`, wanted heat, cooldown), `assertDeltaGreater`, 8-corner `assertBoxInFrame`, audio telemetry, `0` errors.
- **Two-phase P2P (`web/tests/verify-p2p.mjs`):** `zeroAccidentalDriftBreaks` + live ATM/billboard sync + audio parity.
- **Stage 6 Polish Tags:** `L0` (Blender `.py` — No-Band-Aid!) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
