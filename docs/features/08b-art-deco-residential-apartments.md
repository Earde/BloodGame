# Feature Spec: 4-Story Streamline Moderne Coastal Apartments ("CORAL PALMS APTS")

- **Slug:** `08b-art-deco-residential-apartments`
- **Status:** `In Build (Stage 1)`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (8-Stage Loop v6.1)
- **Archetype(s):** `architecture-interior`
- **Parent Feature:** `F08-modular-architectural-variety` (under `E01-visual-realism-overhaul`)
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md)):**
  - `[x]` Stage 0 DAG Scheduling (`node scripts/feature-graph.mjs next` -> `BUILD`), Context Bus init (`.bloodgame/runs/F08b-art-deco-residential-apartments/`)
  - `[x]` Stage 1 Spec, Spatial & `actors.blood` Split Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[ ]` Stage 1.5 Pre-F08b Refactor & Carry-Forward Fixes (`actors.blood` split, `skyline.blood` `best_t` guard, `shop_door_open`/`close` split, vista marquee client spark bit)
  - `[ ]` Stage 2 Assets & 8-Tile Turntable Critic (`coral_palms_apt.glb`, `coral_palms_apt_door.glb`, `coral_palms_apt_lod1.glb`)
  - `[ ]` Stage 3A Wave A Blood Sim (`sim/game/slices/skyline/apartments.blood` + `spatial_tests.blood`) & Tier 2 ABI
  - `[ ]` Stage 3B Parallel Craft (`web/src/slices/skyline/apartments.ts`, Audio buzzer/mailbox/sconce, Scenario `09`, P2P Phase 1J) + Pre-Critic
  - `[ ]` Stage 4 `verify.ps1` (14 steps) -> Stage 5 Flat 5-Critic Panel (`>= 8.0`) -> Stage 6 `L0->L3` Polish -> Stage 7 Meta-Retrospective

## 1. Player Fantasy & Goal
Transform the remaining mid-block monotony along Ocean Drive by replacing **3 more cloned 3-story `deco_hotel` slots (`z = -54.5`, hero enterable `z = -4.0`, `z = 47.5`)** with a soaring **4-story Streamline Moderne Coastal Apartment building ("CORAL PALMS APTS")** crowned by rounded cantilevered balcony slabs with brushed brass nautical railings, porthole stairwell windows, and an iconic weathered cedar-and-steel rooftop water tower. Players can **step directly off the west sidewalk through a new opened planter plaza gap (`idx 9`, `z = -4.0`), open the hinged brass-and-glass lobby double doors, walk into a warm marble-and-terrazzo Art Deco vestibule, press the brass buzzer intercom directory (live multi-tone chime + unit light reaction), pry/loot the inset brass apartment mailboxes (`+$140`, wanted `+1`, `30s` cooldown), and shoot out the exterior balcony globe sconces (`20 HP`, `20s` repair cycle)**.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible`, `DestructibleConfig`, `Interactable`, `Aabb2`, `Circle2`, `Ray2`, `push_out_aabb`, `ray_vs_circle`, `ray_vs_wall_x`, `push_instance`, `variant_tint`, `night_factor`.
  - `web/src/engine/`: `extractGltfPoolsPreserveMaps`, `extractLod1PoolsSharingMaterials`, `disposeGltfGeometriesOnly`, `createMeshPool`, `composeInstanceMatrix`, `flushMeshPools`, `AudioSynthBase`.
  - `assets/scripts/lib/`: `blender_utils.py`, `arm_materials.py` (`pack_jpeg_image` — never raw `foreach_set`), `texture_utils.py` (`SDF_GLYPHS`, `text_dist()`, `strip_glb_lod1_suffixes()`).
  - Existing skyline helpers: `hotel_pos(1/4/7)`, `buildSplitEmissiveLod1Pools` (consider moving to `engine/pool.ts` or shared `skyline/lod.ts` during 3B).
- **Mandatory Pre-F08b Refactor (`actors.blood` is at `442/450` SLOC, `dispatch_prompt_action` at `26/30` CC):**
  - Extract `resolve_on_foot_prompt`, `dispatch_prompt_action`, and `handle_on_foot_prompt` into **`sim/game/world/prompts.blood`** (~105 SLOC, lower CC via slice helper delegation).
  - Extract `spawn_billboard_shatter_burst`, `spawn_shop_marquee_shatter_burst`, `apply_weapon_hit_all`, and `apply_weapon_action` into **`sim/game/world/combat.blood`** (~90 SLOC).
  - Drops `sim/game/world/actors.blood` from `442/450` to **~245/450 SLOC** with plenty of headroom for `F08b` & `F08c`.
- **Carry-Forward Round 2 Retrospective Fixes Bundled into Stage 1.5:**
  1. `sim/game/slices/skyline/skyline.blood`: compare `best_t` against shop/patio ray distance **before** mutating `Destructible` state so a billboard-occluded shot never shatters a marquee behind it.
  2. `web/src/app/world-events.ts` + `web/src/slices/skyline/audio.ts`: split `'shop_door'` -> `'shop_door_open'` / `'shop_door_close'` so remote P2P clients hear the damped latch thud on close.
  3. `sim/game/world/snapshot.blood`: track vista marquee intact bits in `capture_skyline_intact_mask` so remote clients spawn shatter sparks on vista marquees too.
- **Disjoint slice dirs & owners:**
  - `assets/scripts/slices/skyline/` (`coral_palms_apt.py`, `coral_palms_apt_interior.py`, `coral_palms_apt_materials.py`, `coral_palms_apt_door.py` — reusing `coastal_shop_door.py` patterns or clean double-leaf variant).
  - `sim/game/slices/skyline/apartments.blood` (keeps `skyline.blood` `< 300` SLOC!).
  - `web/src/slices/skyline/apartments.ts` (+ audio hooks in `audio.ts`).
- **1-line root registrations (`D0` only):** `sim/game/world/{abi,actors,prompts,combat,emit,snapshot,world,world_tests}.blood`, `sim/game/ffi/wasm_exports.blood`, `web/src/slices/world-abi.ts`, `web/src/app/{hud,bootstrap,debug-api,world-events}.ts`, `assets/scripts/build_all_assets.py`.
- **Anti-slop compliance:** Zero `DodecahedronGeometry`, zero `IcosahedronGeometry`, zero Canvas-2D cross-cards (`noProceduralSlop: 0`), zero `decimate_object()` on architectural boxes/balconies!

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Palette slice (`assets/material-palette.json`):** dielectric **sRGB `[38, 230]`**:
  - `apt_stucco_cream` (`#dfd5c3`), `apt_stucco_seafoam` (`#8bc2b8`), `apt_trim_sage` (`#4a847e`), `apt_lobby_marble` (`#d4c8b4`), `apt_watertower_cedar` (`#7f5b42`), `apt_brass_rail` (`#c89e50`), `apt_glass_lobby` (`#182838`), `apt_sconce_warm` (`#ffd498`), `apt_neon_coral` (`#ff6a78`).
- **Hero illumination & Vista Closure:** Golden-hour sunlight (`17.6h`) rakes across the rounded Streamline Moderne balcony bands and cedar water tower silhouette. At night (`02:00h`), per-unit warm residential windows (slatted blinds, varied lit/dark apartments), lobby sconces, and the `"CORAL PALMS"` coral roof sign glow into selective AgX bloom (`2.10`) with **zero new `PointLight`s** (`localLights` stays **`medium: 4/4`, `high: 6/6`**).
- **Material Budget (`6` meshes / `5` base PBR textures on `coral_palms_apt.glb` — `apt_sconce_glow` shares `apt_window_glow_pbr` for 0 extra VRAM):**
  1. `apt_walls_pbr` (1024×512 JPEG atlas: cream/seafoam stucco from `white_stucco_02`, marble lobby floor from `marble_01` / `terrazzo_tiles`, cedar staves from `wood_planks`)
  2. `apt_trim_brass_pbr` (sage coping, brushed brass balcony railings/mailboxes/intercom, galvanized water tower steel legs & hoops)
  3. `apt_glass_mat` (translucent reflective lobby glazing `alpha=0.28` revealing marble vestibule!)
  4. `apt_neon_sign_pbr` (SDF `"CORAL PALMS"` roof blade sign via `texture_utils.text_dist`)
  5. `apt_window_glow_pbr` (varied per-unit lit/unlit apartment windows with blinds + porthole stairwell glow)
  6. `apt_sconce_glow_pbr` (isolated exterior balcony globe sconces for shoot/shatter darkening, sharing `apt_window_glow_pbr`)
- **LOD1 Strategy (Zero Decimation Spikes, Clean Names):**
  - Exterior-only `coral_palms_apt_lod1.glb` (`4` meshes, closed-door proxy, `16×16` stubs, ZERO `decimate_object`, `strip_glb_lod1_suffixes`).
  - `assets/asset-budgets.json`: `"lod1MaxBytes": 327680` (`<= 320 KB`), `"requireCleanLod1MeshNames": true` (enforced automatically by `verify-assets.mjs` `auditLod1Buffer()`!).
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Across Ocean Drive toward `(-33.75, -4.0)` | 4-story rounded balcony facade + water tower between lower shop (`10.5`) & 3-story hotel (`-25.5`) | Golden hour + planter gap |
  | `02-closeup-detail` | Tight eye-level through open brass lobby doors | Marble vestibule, buzzer intercom panel, brass mailbox bank, frosted globe sconces | Active door open + mailbox loot FX |
  | `03-overview` | Elevated Ocean Drive overview | Alternating 2-story shop / 4-story apt / 3-story hotel rhythm (zero cloned row!) | Rooftop water towers & stepped skyline |
- **Collider-to-GLB & Clearance Table (1:1 parity against existing world layout):**
  | Entity / Asset | Blood AABB / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `coral_palms_apt.glb` (slots `1: z=-54.5`, hero `4: z=-4.0`, `7: z=47.5`) | `(-33.75, sz)`, `X[-38.25..-29.85]`, `Z[sz-5.6..sz+5.6]` (`hx=4.20, hz=5.60`) | `~9.6×16.8×11.2 m` (incl. water tower), `minY = 0.0` | Clears billboard 0 `Z[-17.6..-10.4]` by **`0.80m` Z** (hero `Z[-9.6..1.6]`); clears fuel store (`-26.2`) by **`16.6m` Z**; clears lockup (`15.4`) by **`13.8m` Z**; clears towers (`max_x=-39.0`) by **`0.75m` X**; clears neighbor hotels (`>= 14.5m` spacing) by **`>= 2.9m` Z** | `[ ] 1:1` |
  | `coral_palms_apt_door.glb` (hinged double leaves) | Pivot at lobby jamb `x=-29.85, z=-4.9..-3.1` (`1.8m` wide) | `0.06×2.36×0.88 m` per leaf, `minY = 0.0` | Open arc clears marble vestibule & sidewalk; emitted at `y=0.035m` | `[ ] 1:1` |
  | Planter gap (`idx 9`, `z=-4.0`) | Skip planter wall at `idx 9` (`z=-8.0..0.0`) | `8.0 m` open pedestrian plaza | Direct walk-in path from west sidewalk (`palm_pos(3)` at `(-21.5, -1.5)` sits cleanly north of doorway axis — check hero sightline!) | `[ ] 1:1` |
  | Lobby interior (bench, mailbox bank, intercom) | Interior bounds `x in [-37.6..-30.1], z in [-8.2..0.2]` | Merged into `coral_palms_apt.glb` (zero extra draws!) | Navigable corridor `>= 1.8m` | `[ ] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs --type textures`):**
  | Asset / PBR | Source URL | License | Target File | Notes |
  | --- | --- | --- | --- | --- |
  | `white_stucco_02` | https://polyhaven.com/a/white_stucco_02 | `CC0-1.0` | `assets/sources/textures/white_stucco_02` | Reused cream/seafoam Streamline Moderne stucco |
  | `marble_01` | https://polyhaven.com/a/marble_01 | `CC0-1.0` | `assets/sources/textures/marble_01` | Classic Art Deco marble vestibule tiles (or reuse `terrazzo_tiles` for zero VRAM hit) |
  | `wood_planks` | https://polyhaven.com/a/wood_planks | `CC0-1.0` | `assets/sources/textures/wood_planks` | Weathered cedar staves for iconic rooftop water tower |
  | `terrazzo_tiles` | https://polyhaven.com/a/terrazzo_tiles | `CC0-1.0` | `assets/sources/textures/terrazzo_tiles` | Reused warm speckled lobby floor trim |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:**
  - **Lobby Double Doors:** `CLOSED -> OPENING -> OPEN -> CLOSING -> CLOSED` (`E` toggle, eased sin swing, prompt clears inside).
  - **Buzzer Intercom Directory:** `IDLE -> BUZZING (chime + lobby indicator pulse + unit light flicker, 6s cooldown) -> IDLE`.
  - **Brass Mailbox Bank:** `READY -> LOOTED (+$140, wanted +1, brass/spark burst) -> COOLDOWN (30s) -> READY`.
  - **Balcony Globe Sconces (hero & vista):** `INTACT (20 HP) -> FALLING/SHATTER (sparks + glass shards) -> BROKEN (darkened at night) -> REPAIRING (20s hold + 1.4s ease) -> INTACT`.
- **`WorldClock` reactivity:** Per-unit night apartment windows (varied lit/unlit rooms with venetian blinds), porthole stairwell glow, `"CORAL PALMS"` roof neon sign, and balcony sconces turn OFF at midday (`12:00h`) and glow warm at dusk/night (`02:00h`).
- **Unique identity / zero fake shells:** Hero building (`z = -4.0`) is 100% walk-in enterable with marble vestibule, intercom, mailboxes, and lobby bench; vista slots (`z = -54.5, 47.5`) carry distinct pastel tint variation and shootable sconces.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state (`@budget(max_heap_allocs: 0)`):** `ApartmentState` in `sim/game/slices/skyline/apartments.blood` (`door_open`, `door_angle`, `mailbox_it`, `mailbox_loot_count`, `intercom_it`, `sconce` `Destructible`, `vista_sconce_0/1`, `sfx_*` seqs).
- **Tier 2 ABI (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):**
  - `MESH_CORAL_PALMS_APT = 86`, `MESH_CORAL_PALMS_DOOR = 88`
  - `PROMPT_APT_DOOR = 16`, `PROMPT_APT_INTERCOM = 17`, `PROMPT_APT_MAILBOX = 18` (with matching keys in `hud.ts` `PROMPT_LABELS` -> `promptParity: 18/18`!)
  - Append-only telemetry & snapshot extension (`SNAPSHOT_MAGIC` bump `1350.0 -> 1351.0`).
- **Zero new PointLights:** Baked warm window/sconce/sign emissives only (`localLights` stays **`medium: 4/4`, `high: 6/6`**).
- **Draw-Call Headroom Guard (`night 193/195`, `p2p-05 overview 191/195`):**
  - Replacing 3 of the remaining 7 `deco_hotel` slots keeps `deco_hotel` at 4 slots (still instanced!).
  - Distance-based `aptLodDistSq = 28m (med) / 185m (high)` and `aptDoorCullDistSq = 28m (med) / 72m (high)` (no `full + lod1` double-pool straddling on `high`, and any Coral Palms slot renders shatterable ground sconces at `< 28m` on `medium`).
  - Also audit distant night skyline emissive shader diagonal window cutouts during Stage 3B (C1 minor).
- **Web Audio (`web/src/slices/skyline/audio.ts`):** distinct lobby door open chime / close thud (remote event split!), retro electric buzzer intercom hum + soft chime, brass mailbox pry/latch + coin chime, balcony sconce glass pop shatter.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `medium <= 195 draws / 650k tris / 360 MB VRAM`, `high <= 240 draws / 900k tris / 448 MB VRAM`.
- **Target deltas:** `p2p-05 overview <= 191/195`, `lookdev night <= 193/195` (aiming to reclaim `2-4` draws via shared LOD1 pooling), `highTwoCar < 865k/900k`, `sim.wasm < 260 KiB` (`< 51%` of `512 KiB`), `coral_palms_apt.glb <= 1.2 MB`, `coral_palms_apt_lod1.glb <= 320 KB`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/skyline/skyline_tests.blood` (apt door open/close, interior corridor entry + push-out, intercom buzz/cooldown, mailbox loot/wanted/cooldown, hero & vista sconce shatter/20s repair, billboard-occluding-marquee `best_t` guard, snapshot round-trip) + `sim/game/world/spatial_tests.blood` (all 3 apt slots clear billboard 0, fuel store, lockup, towers, neighbor hotels, planter gap `idx 9`).
- **Scenario:** `web/tests/scenarios/09-art-deco-residential-apartments.mjs` (`01..03.png`, `05-night-hero.png`, 8-frame `04-filmstrip.png`, `assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors).
- **P2P:** `web/tests/lib/p2p-phase1j.mjs` wired into `web/tests/verify-p2p.mjs` verifying door open/close SFX parity, intercom buzz, mailbox loot, sconce shatter/spark decay/repair.
- **Stage 5/6/7:** Fresh 5-Critic Panel (`>= 8.0`, min dim `>= 7`, `criticalDefects: []`) + Stage 7 retrospective before `F08c`.
