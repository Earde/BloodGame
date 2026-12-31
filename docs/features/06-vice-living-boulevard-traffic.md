# Feature Spec: Vice Coast Living Boulevard Traffic & VCPD Pursuit

- **Slug:** `06-vice-living-boulevard-traffic`
- **Status:** `In Build`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.5)
- **Archetype(s):** `vehicle`, `gameplay-system-ui-audio`, `world-prop-env`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Plan & CC0 Sourcing Table complete *(palette/budget JSON deferred until `verify.ps1` completes)*
  - `[ ]` Stage 2 Assets & 8-Tile Turntable Critic (`vice_cruiser.glb`, `vcpd_cruiser.glb` + `_lod1.glb` variants)
  - `[ ]` Stage 3A Wave A Sim/P2P (`sim/game/slices/traffic/`) + Lighting/Calibration/Clay Lock
  - `[ ]` Stage 3B Parallel Craft Leads (frozen baseline) + Unified LookDev Pre-Critic (`>= 8.0/10`) + Scenario `06` & P2P Phase
  - `[ ]` Stage 4 `verify.ps1` (14 steps incl. `checkPromptParity` & `checkLod1TextureShare`) -> Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
Turn the sunlit coastal boulevard from an empty showcase road into a **living, reactive 1980s Miami Vice street** with zero extra `LocalLightManager` PointLights:
- **6 autonomous boulevard cruisers** circulate continuously along the outer lanes (`x = +6.15` northbound, `x = -6.15` southbound), leaving the inner lanes clear for high-speed Ferrari 458 weaving and drifting:
  - **4× Pastel Vice Cruisers** (`vice_cruiser.glb`): classic boxy 1980s American sedan silhouette tinted via `instanceColor` in sunlit coastal pastels (seafoam mint, coral salmon, warm cream, powder coastal blue).
  - **2× `VCPD 06` Patrol Cruisers** (`vcpd_cruiser.glb`): crisp black-and-white livery with front push bar, crisp `"VCPD"` / `"06"` side decals, and roof-mounted red/blue strobe lightbar.
- **Defensive yield & braking:** Cruisers scan **`13.5 m`** ahead along their lane for the player vehicle, player on foot, or slower traffic, braking smoothly with glowing red brake lights (`FLAG_BRAKING`) and firing a classic dual-tone **horn SFX** when cut off.
- **Wanted-heat VCPD pursuit:** Whenever the player carries **`wanted_level >= 1★`** (from hacking the Hotel ATM, robbing Vice Fuel, or hijacking traffic), `VCPD 06` patrol cruisers flip **`siren_on`** — triggering alternating HDR red/blue roof lightbar strobes (selective AgX Bloom), pulsing **siren SFX**, and a pursuit speed boost along the boulevard.
- **Shoot / ram disable & auto-recovery:** Shooting (`Ray2`) or ramming (`>= 5.0 m/s`) disables a cruiser into smoking/sparking wreckage (`sim.core.Destructible`), then **auto-repairs after `20.0 s`** and rejoins traffic cleanly.
- **Classic GTA hijacking (`[E]`):** Walk up to any nearby cruiser on foot to see **`PROMPT_HIJACK_CAR = 12`**. Press **`E`** to eject/hijack it for **`+$100` cash**, raising **`1★` wanted heat** for a pastel Vice Cruiser or **`2★`** for a `VCPD 06` patrol cruiser, then **drive it seamlessly and exit** back onto the boulevard.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible` (`INTACT -> BROKEN -> REPAIRING -> INTACT`), `Ray2`, `Circle2`, `Aabb2`, `push_out_aabb`, `push_out_circle`, `ray_vs_circle`, `EntityIdentity` (`variant_tint`, `variant_yaw_offset`), `WorldClock`/`night_factor`, `Rng`, `FloatCursor`, `push_instance`.
  - `web/src/engine/`: `pool.ts` (`extractGltfPoolsPreserveMaps`, `extractLod1PoolsSharingMaterials`, `disposeGltfTexturesAndScene`, `composeInstanceMatrix`), `local-lights.ts` (`createGroundLightPool` for fake asphalt headlight/strobe pools — zero real PointLights!), `decals.ts` (`createContactShadowPool` for grounded vehicle shadows), `audio-synth.ts` (`AudioSynthBase`), `surface-patches.ts` (`applyVertexAoWearPatch`), `shader-utils.ts` (`chainOnBeforeCompile`), `slice.ts` (`RenderSlice`).
  - `assets/scripts/lib/`: `blender_utils.py` (`apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `export_lod1_glb`, `downscale_scene_images`), `arm_materials.py` (`clamp_dielectric_srgb`, `pack_jpeg_image`, `make_arm_pbr_mat`), `pbr_materials.py` (`wire_gltf_occlusion`, `make_clearcoat_paint_mat`, `make_tinted_glass_mat`, `make_emissive_mat`, `make_satin_alloy_mat`), `texture_utils.py` (`encode_rgb_png`, `fbm_tile`, `height_to_normal`).
- **Disjoint slice dirs & owners:** `sim/game/slices/traffic/` · `assets/scripts/slices/traffic/` · `web/src/slices/traffic/`
- **1-line root registrations (`D0` only):** `sim/game/world/world.blood` · `web/src/app/bootstrap.ts` · `assets/scripts/build_all_assets.py`
- **Zero new `LocalLightManager` PointLights:** Traffic headlights, taillights, brake lamps, and `VCPD 06` red/blue strobe bars render via `FLAG_EMISSIVE` / `FLAG_BRAKING` + selective AgX Bloom (`threshold = 2.10`) + `createGroundLightPool` decals — keeping the multi-slice cap strictly at **`medium = 6/6`, `high = 10/10`**.

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Concept Keyframes (`refs/`):** [ref-hero.jpg](06-vice-living-boulevard-traffic/refs/ref-hero.jpg) · [ref-detail.jpg](06-vice-living-boulevard-traffic/refs/ref-detail.jpg) · [ref-overview.jpg](06-vice-living-boulevard-traffic/refs/ref-overview.jpg)
- **Global Craft Bar:** [ref-01-hero-3quarter.jpg](../../references/ref-01-hero-3quarter.jpg) · [ref-02-chase-action.jpg](../../references/ref-02-chase-action.jpg) · [ref-03-street-overview.jpg](../../references/ref-03-street-overview.jpg)
- **Planned Palette Slice (`assets/material-palette.json` — `traffic_*`, to add after `verify.ps1`):**
  - All opaque dielectrics strictly in **sRGB `[38, 230]`**, **`256 px/m`** texel density, bevel radii `0.015–0.030 m`, clearcoat paint `coat_weight = 1.0`, hard ARM `occlusionTexture` + packed ORM scalar guard (`1, 1, '#fff'`), compact JPEG packing via `pack_jpeg_image`:
  - `traffic_body_seafoam` `#8ec4b8` · `traffic_body_coral` `#dfa090` · `traffic_body_cream` `#dfd4be` · `traffic_body_powder_blue` `#8faec8` (all r `0.18`, m `0.08`, clearcoat `1.0` — untinted trim separated from tintable `cruiser_body`).
  - `traffic_vcpd_black` `#282c32` (sRGB `40`, above floor `38`, r `0.20`, m `0.12`, clearcoat `1.0`) · `traffic_vcpd_white` `#e0dfd8` (sRGB `224`, below ceiling `230`, r `0.24`, m `0.0`, clearcoat `1.0`).
  - `traffic_chrome_trim` `#c8ccd0` (r `0.18`, m `0.95`) · `traffic_tire_rubber` `#2a2c30` (sRGB `42`, r `0.86`, m `0.0`) · `traffic_glass_tinted` `#182432` (r `0.05`, m `0.22`, clearcoat `1.0`).
  - Emissives (Bloom `threshold = 2.10`): `traffic_headlight` `#ffe8be` (`3.8` night / `1.2` dusk), `traffic_taillight` `#ff1a1a` (`2.6` running / `4.6` braking), `traffic_strobe_red` `#ff1820` (`5.2` active strobe), `traffic_strobe_blue` `#1888ff` (`5.2` active strobe).
- **Hero Illumination & Vista Closure:**
  - Golden Hour `17.6h` key lights pastel sedan flanks and VCPD chrome bumpers cleanly against the wet asphalt, emerald hillside, and distant Art Deco skyline silhouette (`heroShadowBuried: false`).
  - Dusk/Night (`20.2h`): warm cruiser headlights cast ground pools ahead, red taillights anchor lane depth, and `VCPD 06` strobes alternate crisp red/blue reflections on the wet boulevard without exceeding the PointLight cap.
- **Exact Spatial Lanes & Clearances (verified vs `sim/game/slices/boulevard/boulevard.blood`):**
  - Carriageway width: `x ∈ [-9.20, +9.20]` (`18.4 m`; West curb edge `-9.20`, East curb edge `+9.20`, lamps at `±10.6`, hydrants at `±9.65`).
  - **Northbound outer lane:** `x = +6.15` (`3.05 m` clear of East curb; cruiser half-width `0.98 m` leaves **`2.07 m`** margin to curb).
  - **Southbound outer lane:** `x = -6.15` (`3.05 m` clear of West curb; **`2.07 m`** margin to curb).
  - **Player center corridor:** `x ∈ [-4.0, +4.0]` stays open for Ferrari 458 weaving, Vice Lockup entry, and Vice Fuel forecourt turns.
  - **Spawn distribution (`z ∈ [-68, +68]`):** 6 cruisers staggered cleanly (`>= 18.0 m` longitudinal separation per lane) so initial Hero/Overview shots show immediate street life with zero overlap.
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Low 3/4 behind player Ferrari 458 looking N along boulevard | Red Ferrari foreground vs pastel Vice Cruiser (SB) & `VCPD 06` (NB) + Art Deco hotels + emerald hillside | Golden Hour `17.6h` |
  | `02-closeup-detail` | Sidewalk-height 3/4 on stopped `VCPD 06` cruiser at dusk/night | Push bar, crisp `"VCPD"`/`"06"` livery, protagonist facing cruiser w/ `PROMPT_HIJACK_CAR`, red/blue roof strobe bloom on wet asphalt | Dusk/Night `20.2h` |
  | `03-overview` | Elevated wide coastal overview | 6-car traffic flow across both outer lanes + Vice Fuel + Vice Lockup + Art Deco strip + ocean seawall | Golden Hour `17.6h` |
- **Collider-to-GLB & Clearance Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  | Entity / Asset | Blood AABB / Pivot | GLB Budget (`minY`) | LOD1 Variant | Clearance | Parity |
  | --- | --- | --- | --- | --- | --- |
  | `vice_cruiser.glb` (×4) | `hx = 0.98, hy = 0.72, hz = 2.38`, centered pivot | **`<= 10,000 tris`**, `minY = 0.0`, `<= 6 mats`, `pack_jpeg_image` | `vice_cruiser_lod1.glb` **`<= 1,850 tris`** | `2.07 m` to curb; `>= 18 m` initial headway | `[ ] 1:1` |
  | `vcpd_cruiser.glb` (×2) | `hx = 0.98, hy = 0.78, hz = 2.45` (incl. push bar), centered pivot | **`<= 10,500 tris`**, `minY = 0.0`, `<= 6 mats`, `pack_jpeg_image` | `vcpd_cruiser_lod1.glb` **`<= 1,900 tris`** | `2.07 m` to curb; `>= 18 m` initial headway | `[ ] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs --query "<q>"`):**
  | Target Surface / Reference | Poly Haven ID | Source URL | License | Target File / Reuse | Notes |
  | --- | --- | --- | --- | --- | --- |
  | Chrome / bumper / push-bar steel | `metal_plate_02` | https://polyhaven.com/a/metal_plate_02 | `CC0-1.0` | Micro-roughness / trim reference (`<= 512 px` JPEG) | `84,488` downloads; clean metallic plate grain |
  | Painted cruiser body wear ref | `painted_metal_shutter` | https://polyhaven.com/a/painted_metal_shutter | `CC0-1.0` | Subtle clearcoat orange-peel / roughness reference | `57,528` downloads |
  | Tire tread & rubber trim | `rubber_tiles` | https://polyhaven.com/a/rubber_tiles | `CC0-1.0` | Tire/bumper rubber roughness band ref (`r = 0.86`) | `124,611` downloads |
  | Rubber grain alt | `rubberized_track` | https://polyhaven.com/a/rubberized_track | `CC0-1.0` | Matte sidewall texture reference | `23,537` downloads |
  | Vintage car silhouette ref | `covered_car` | https://polyhaven.com/a/covered_car | `CC0-1.0` | Proportions & wheel-arch scale reference only | `39,006` downloads (draped prop — cruiser meshes authored in Blender w/ `blender_utils.py`) |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Traffic Roster (6 vehicles):** `4×` pastel Vice Cruisers (`idx 0..3`: seafoam, coral, cream, powder blue) + `2×` `VCPD 06` patrol cruisers (`idx 4..5`: black/white w/ lightbar & push bar).
- **Lane AI & Defensive Yield:** NB lane `x = +6.15` (`z` wraps `+82 -> -82`), SB lane `x = -6.15` (`z` wraps `-82 -> +82`). Scans **`13.5 m`** ahead in lane: slows smoothly or stops when blocked by player vehicle, player on foot, or lead cruiser (`FLAG_BRAKING` on), triggering **`horn` SFX** on sudden cut-offs.
- **Wanted-Heat VCPD Pursuit:** When `wanted_level >= 1★`, both `VCPD 06` cruisers activate **`siren_on = 1`**, strobe red/blue roof bars (`5.2` HDR emissive alternating at deterministic tick rate), boost cruise speed, and fire pulsing **siren SFX**. When `wanted_level` decays back to `0★`, sirens shut off and cruisers return to normal patrol cadence.
- **Destructible Lifecycle:** `INTACT -> BROKEN (20.0 s) -> REPAIRING (1.4 s) -> INTACT` via `sim.core.Destructible`. Shooting (`Ray2`) or ramming (`>= 5.0 m/s`) disables the cruiser with smoke + spark burst + crunch SFX; after `20.0 s` it auto-repairs and smoothly resumes lane patrol.
- **GTA Hijacking & Driving:** On-foot proximity (`<= 2.8 m`) surfaces **`PROMPT_HIJACK_CAR = 12`** (`'HIJACK CRUISER (+$100)'`). Pressing **`E`** grants **`+$100` cash**, sets **`wanted_level = max(wanted_level, 1★)`** for Vice Cruiser or **`2★`** for `VCPD 06`, seats the player inside, and hands steering/throttle directly to the player until they exit (`E`) back onto the sidewalk/road.
- **`WorldClock` reactivity:** Daytime cruises rely on clearcoat paint + chrome + emerald/pastel reflections (`headlights = 0.0`); dusk/night turns on warm headlights, red taillights, and ground light pools via `FLAG_EMISSIVE` + `night_factor`.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state (`@budget(max_heap_allocs: 0)`):** `sim/game/slices/traffic/traffic.blood` holds fixed-capacity array of `TRAFFIC_COUNT = 6` cruiser slots (`pos x/y/z`, `yaw`, `speed`, `lane`, `kind`, `siren_on`, `braking`, `honk_cd`, `hijacked_by`, `Destructible`) + monotonic SFX seq counters. Zero per-tick heap allocations; client transient smoke/spark decay stepped in `world.apply_snapshot`.
- **Tier 2 ABI extension (continuing directly from live `TELEMETRY_FLOATS = 78`, `SNAPSHOT_MAGIC = 1347.0`, `SNAPSHOT_SKYLINE_OFFSET = 368`, `SNAPSHOT_FLOATS = 384`, `MESH_HOTEL_ATM = 60`):**
  - Mesh kinds (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):
    - `MESH_VICE_CRUISER = 62.0`
    - `MESH_VCPD_CRUISER = 64.0`
  - Prompt tag (`sim/game/slices/traffic/traffic.blood` ↔ `web/src/app/hud.ts`, verified by Loop v5.5 `checkPromptParity`):
    - `PROMPT_HIJACK_CAR = 12` (`'HIJACK CRUISER (+$100)'`)
  - Telemetry extension (`TELEMETRY_FLOATS`: **`78 -> 86`**, `+8` floats):
    - `[78]`: `active_traffic_count` (`0..6`)
    - `[79]`: `disabled_traffic_count` (`0..6`)
    - `[80]`: `vcpd_siren_active` (`0/1`)
    - `[81]`: `hijacked_cruiser_count` (`0..6`)
    - `[82]`: `sfx_traffic_horn_seq`
    - `[83]`: `sfx_traffic_siren_seq`
    - `[84]`: `sfx_traffic_disable_seq`
    - `[85]`: `sfx_traffic_hijack_seq`
  - Snapshot extension (`SNAPSHOT_MAGIC`: **`1347.0 -> 1348.0`**, `SNAPSHOT_TRAFFIC_OFFSET = 384`, `SNAPSHOT_FLOATS`: **`384 -> 456`**, `+72` floats = `6 × 12` floats per cruiser incl. `x, z, yaw, speed, flags, siren_timer, hijacked_by, destructible state/hp/timer, spare`):
    - Exact offset layout finalized in `sim/game/slices/traffic/traffic_wire.blood` alongside `sim/game/ffi/wasm_exports.blood` smoke-test array sync (`86` / `456`).
- **P2P sync:** Host-authoritative traffic simulation, braking/yield decisions, VCPD sirens, hijacking ownership, and disable/repair timers. Reliable `control` events mirror discrete SFX (`horn`, `disable`, `hijack`) with zero double-SFX on Client (`skipDiscreteEvents = true` in `updateFromTelemetry()`).
- **Audio (`web/src/slices/traffic/audio.ts`):** Dual-tone 80s sedan horn, VCPD wail/yelp siren loop (gated by `vcpd_siren_active`), collision crunch/glass disable SFX, door-slam hijack SFX.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `low <= 120 / 300k / 256 MB`, `medium <= 200 / 750k / 384 MB`, `high <= 280 / 1.5M / 512 MB` (assert `lowTwoCar` & `mediumTwoCar`).
- **Estimated delta (instanced + LOD1 material sharing via `extractLod1PoolsSharingMaterials`):**
  - Draws: `+6..10` instanced batches (2 cruiser GLBs × shared material groups, `castShadow = false` on `low`/`medium` or selective chassis shadow on `high`).
  - Tris: **`lowTwoCar`** `~+11,200` tris (`4×1,850 + 2×1,900`), **`medium`/`high`** `~+61,000` tris (`4×10,000 + 2×10,500`) — keeping `lowTwoCar` comfortably under `85%` (`255k / 300k`)!
  - VRAM: `<= +4–8 MB` total (`256/512 px` packed JPEG textures, **zero** LOD1 texture duplication enforced by Loop v5.5 `checkLod1TextureShare`).
  - Local lights: **`+0` `LocalLightManager` PointLights** (`medium = 6/6`, `high = 10/10`).
  - WASM: `~+6–10 KiB` (well below `< 512 KiB` ceiling).
  - SLOC / CC: every prod file `<= 450` SLOC (roots `<= 300`), max Blood CC `<= 30`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/traffic/traffic_tests.blood` (lane wrap, `13.5 m` defensive yield/braking, `wanted_level >= 1★` VCPD siren + boost, shoot/ram disable + `20.0 s` auto-repair, `[E]` hijack `+$100` + `1★`/`2★` + drive/exit, determinism, snapshot round-trip, 0 allocs) + updated `sim/game/world/spatial_tests.blood` (lane curb clearances).
- **Architecture & Asset gates:** `npm --prefix web run verify:arch` (incl. `checkPromptParity` verifying `PROMPT_HIJACK_CAR = 12`, `checkLod1TextureShare` verifying shared LOD1 materials, and multi-slice light cap), `node web/tests/verify-assets.mjs`, `node web/tests/verify-turntable.mjs --asset vice_cruiser.glb` & `vcpd_cruiser.glb`.
- **Scenario (`web/tests/scenarios/06-vice-living-boulevard-traffic.mjs`):** `01..03.png`, 6-frame `04-filmstrip.png` (`48px` footer) proving active lane flow, defensive braking + horn, VCPD siren strobe pursuit under wanted heat, disable spark/smoke + repair, and `[E]` hijack (`+$100`, `1★`/`2★`, drivable).
- **Two-phase P2P (`web/tests/verify-p2p.mjs`):** `zeroAccidentalDriftBreaks` + live traffic/siren/hijack sync + audio parity + particle decay.
- **Stage 6 Polish Tags:** `L0` (Blender `.py` — No-Band-Aid!) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
