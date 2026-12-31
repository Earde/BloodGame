# Feature Spec: GTA-Style Inventory, Weapons, Car Boarding & Door Cracking

- **Slug:** `02-interactions-inventory-breach`
- **Status:** `In Critic Review`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.1)
- **Archetype(s):** `weapon-combat`, `architecture-interior`, `gameplay-system-ui-audio`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 CC0 Fetch + 6 Blender 5.3 Assets + `protagonist.glb` (`Aim`/`Interact` clips) + 8-Tile Turntables (8/8 PASS)
  - `[x]` Stage 3A Blood Sim (`sim/game/slices/interactions/`, split `character_wire.blood`, Two-Tier ABI `54 / 1343.0 / 244`) + Lighting Lock
  - `[x]` Stage 3B Parallel Craft Leads (`attachHandItem`, `interactions` render/audio, VFX, HUD, `world-events.ts`, `debug-api.ts`) + LookDev Pre-Critic fixes + Scenario/2-Phase P2P
  - `[x]` Stage 4 `verify.ps1` (14/14 steps PASS) -> Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
The player explores the Vice Coast proving ground with a full GTA-style interaction toolkit:
- **Inventory & Weapons:** Switch between **`[1]` Unarmed/Fists**, **`[2]` 9mm Service Pistol** (`12/36`), **`[3]` Crowbar**, and **`[4]` 7.62 Bolt-Action Rifle** (`5/20`, locked until looted inside the lockup), or cycle with **`[Q]`**. Fire/swing with **`[LMB]`** or **`[F]`** (when armed; `[F]` remains Emote when unarmed), reload with **`[G]`** or auto-reload on empty.
- **Enterable Stash Lockup & Door Cracking:** Just west of the track (`x = -15.5, z = 18.0`, `4.7 m` apron gap from the lane edge) stands **`VICE LOCKUP 04`**, a 100% enterable Art Deco concrete/stucco security lockup with a thick reinforced steel security door, brass padlock, keypad status LED, recessed tinted Fresnel side window, hanging industrial lamp driven by `WorldClock` + manual wall light switch, and a hinged military weapon crate inside.
- **Multiple Breach Verbs:** Hold **`[E]`** on the locked door to pick/crack the lock (`1.8 s` bare hands, `0.95 s` with Crowbar equipped, with 25% tumbler ticks and sparks), OR force-breach the padlock by shooting it with the 9mm Pistol / 7.62 Rifle or smashing it with the Crowbar — shattering the padlock with a directional spark burst and swinging the door wide open (`112°`).
- **Looting, Reactivity & Boarding:** Walk inside through the real doorway, press **`[E]`** on the military crate to swing open its hinged lid (`92°`), loot the **7.62 Rifle** + refill ammo, toggle the interior lamp switch (`[E]`), and step back outside to seamlessly board/exit the crimson **Ferrari 458 Spider** (`[E]`, auto-holstering handheld weapons while driving).

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `abi.blood`, `math.blood`, `clock.blood` (`night_factor`), `collision.blood` (`Aabb2`, `Circle2`, `Ray2`, `push_out_aabb`, `ray_vs_circle`), `destructible.blood` (`Destructible`), `interactable.blood` (`Interactable`), `cursor.blood` (`FloatCursor`, `push_instance`).
  - `web/src/engine/`: `abi.ts`, `wasm.ts`, `slice.ts`, `pool.ts` (`extractGltfPoolsPreserveMaps`, `collectMaterialTextures`, `flushMeshPools`, `disposeGltfScene`), `character-rig.ts`, `local-lights.ts` (`createLocalLightManager`, `createGroundLightPool`), `vfx-atlas.ts`, `decals.ts`, `audio-synth.ts`, `net.ts`, `shader-utils.ts`.
  - `assets/scripts/lib/`: `blender_utils.py` *(read-only — do NOT edit, `443/450` SLOC)*, `pbr_materials.py`, `texture_utils.py`, `character_utils.py`.
- **New reusable shared primitive:**
  - `web/src/engine/character-rig.ts`: `attachHandItem(rig, boneName, itemsBySlot)` bone attachment helper (zero per-frame allocs) + remove unused `clipNamesFallback`.
- **Disjoint slice dirs:**
  - `sim/game/slices/interactions/` (`inventory.blood`, `lockup.blood`, `interactions_tests.blood`)
  - `sim/game/slices/character/character_wire.blood` (split out of `character.blood` to keep files well under `450` SLOC)
  - `assets/scripts/slices/interactions/` (`weapon_pistol.py`, `weapon_crowbar.py`, `weapon_rifle.py`, `stash_crate.py`, `security_door.py`, `stash_house.py`)
  - `web/src/slices/interactions/` (`interactions.ts`, `audio.ts`)
  - `web/src/app/world-events.ts` (extracted host/client P2P event dispatcher keeping `bootstrap.ts <= 300` SLOC)
- **1-line root registrations (`D0` only):**
  - `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`.

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
*(Locked by `D1` Art Direction & Sourcing Planner — concept keyframes in `docs/features/02-interactions-inventory-breach/refs/{ref-hero,ref-detail,ref-overview}.jpg`, canonical `interactions_*` swatches in `assets/material-palette.json`.)*

- **Palette Slice (`assets/material-palette.json`, dielectric sRGB strictly `[38, 230]`, `256 px/m`):**
  | Swatch | Hex (sRGB) | Roughness | Metalness | Clearcoat / Emissive | Role |
  | --- | --- | --- | --- | --- | --- |
  | `interactions_stucco_cream` | `#d8cbb8` (216,203,184) | `0.86` | `0.00` | — | Matte cream Art Deco exterior stucco |
  | `interactions_stucco_coral` | `#cc7e6d` (204,126,109) | `0.86` | `0.00` | — | Matte coral Art Deco lower band / fascia |
  | `interactions_trim_teal` | `#4a8f8c` (74,143,140) | `0.80` | `0.00` | — | Untinted teal Art Deco speed-band trim |
  | `interactions_concrete_slab` | `#8e8a82` (142,138,130) | `0.84` | `0.00` | — | Plinth, pilasters, jambs & interior slab |
  | `interactions_crate_wood` | `#7a5b3e` (122,91,62) | `0.78` | `0.00` | — | Weathered wooden military stash crate |
  | `interactions_door_steel` | `#405060` (64,80,96) | `0.48` | `0.35` | — | Satin painted reinforced steel door |
  | `interactions_crowbar_red` | `#ba322e` (186,50,46) | `0.46` | `0.20` | — | Satin painted red steel prybar body |
  | `interactions_gunmetal` | `#464b52` (70,75,82) | `0.24` | `0.90` | — | Pistol/rifle receiver, barrel & door hardware |
  | `interactions_brass` | `#c49a4c` (196,154,76) | `0.24` | `0.92` | — | Padlock body & shackle clasp accents |
  | `interactions_window_glass` | `#263442` (38,52,66) | `0.06` | `0.15` | `clearcoat: 1.0` | Dark Fresnel tinted recessed window glass |
  | `interactions_keypad_led_red` | `#ff362e` | `0.14` | `0.00` | `emissive: 3.2` | Locked security keypad status LED |
  | `interactions_keypad_led_amber` | `#ffb238` | `0.14` | `0.00` | `emissive: 2.8` | Cracking/picking keypad status LED |
  | `interactions_keypad_led_emerald` | `#2ce082` | `0.14` | `0.00` | `emissive: 2.8` | Unlocked/breached keypad status LED |
  | `interactions_pendant_bulb` | `#ffd699` | `0.12` | `0.00` | `emissive: 3.4` | Warm interior hanging industrial lamp bulb |

- **Hero Illumination:** Golden-hour key sun (`#ffd29d`–`#ffb86c`, ~28°–35° elevation) rakes diagonally across the east `VICE LOCKUP 04` stucco facade, steel door bevels, brass padlock, protagonist, and crimson Ferrari 458 Spider clearcoat. Cool cobalt sky fill (`#7bb6f0`) lifts recessed jambs, shadowed asphalt, tires, and underside hardware so dark metals remain readable (`heroShadowBuried: false`). Inside the lockup, the `WorldClock`-reactive hanging industrial pendant lamp (`#ffd699`) casts a warm amber pool across the concrete floor, open wooden crate, and scoped 7.62 rifle, contrasting against the cool Fresnel window reflection. Selective HDR bloom (`>= 1.50`, target `2.10`) triggers cleanly on keypad LEDs, pendant bulb, and sun glints only.
- **Vista Closure & Zero Fake Buildings:** `VICE LOCKUP 04` is a 100% enterable single-story Art Deco concrete/stucco security shell (`0.24 m` real wall thickness, concrete interior floor/walls/ceiling, rooftop stepped parapet + AC unit + conduit, crisp painted `VICE LOCKUP 04` signage, recessed dark Fresnel window revealing the real lit interior). Exterior apron (`4.7 m` wide) transitions via beveled curbs onto the weathered asphalt proving-ground lane framed by palms, dunes, bollards, streetlights, ocean horizon, and cloudy golden-hour HDRI sky (`#3b82d6` -> `#6faae0` -> `#ff9a76`) — zero bald slab cutoffs or fake boxes. Separate tintable stucco submeshes from untinted concrete/teal trim (`<= 6` material groups on `stash_house.glb`).

- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Reference Keyframe | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | [ref-hero.jpg](02-interactions-inventory-breach/refs/ref-hero.jpg) | Golden-hour 3/4 exterior framing `VICE LOCKUP 04`, east door/padlock/keypad, protagonist (coral jacket + 9mm pistol low-ready), and crimson Ferrari 458 Spider | Matte stucco/concrete vs satin steel door vs brass/gunmetal vs clearcoat Ferrari vs Fresnel glass | Locked door + red keypad LED |
  | `02-closeup-detail` | [ref-detail.jpg](02-interactions-inventory-breach/refs/ref-detail.jpg) | Tight 3/4 close-up on east door seam, bolted hasp + brass padlock, red-LED keypad, `VICE LOCKUP 04` fascia signage, and recessed window `WorldClock` Golden Hour (`17:36`) daylight glass view into the lockup interior | Raking stucco grain, satin steel door sheen, bright brass highlight, and cool daylight Fresnel glass view of the unlit interior crate (pendant lamp switches ON automatically at night or via the interior wall switch) | Breach target & loot tease |
  | `03-overview` | [ref-overview.jpg](02-interactions-inventory-breach/refs/ref-overview.jpg) | Elevated wide 3/4 golden-hour overview of lockup beside weathered asphalt track, parked Ferrari, protagonist walking toward east door, ocean horizon | Clear `4.7 m` apron spacing, 1:1 car/person/building scale parity, closed coastal vista & palm silhouettes | Spatial layout & approach |

- **Collider-to-GLB & Clearance Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  *(Proving-ground scope note: consistent with `01-playable-character.md` §3, this isolated feature slice mounts `VICE LOCKUP 04` directly on the weathered coastal asphalt proving ground; full boulevard aprons, curbs, palms, dunes, bollards, and streetlights are deferred to the dedicated `environment` slice.)*
  | Entity / Asset | World Pos / Blood AABB / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `stash_house.glb` | Center `(-15.5, 0.0, 18.0)`, `X: [-17.8, -13.2]`, `Z: [15.5, 20.5]`, height `3.15 m`, wall `0.24 m`, east doorway `x=-13.2, z=[17.3, 18.7]` (`1.40 m × 2.25 m`) | `minY = 0.000 ± 0.02`, `4.6 × 3.15 × 5.0 m` | `4.7 m` apron to lane edge; `1.40 m` doorway | `[x] 1:1` |
  | `security_door.glb` | Hinge pivot `(-13.2, 0.0, 17.32)`, padlock hitbox `(-13.12, 1.05, 18.52)`, swing `0° -> 105°/112°` | `minY = 0.000 ± 0.02`, `1.36 × 2.22 × 0.08 m` | `>= 1.28 m` open doorway | `[x] 1:1` |
  | `stash_crate.glb` | Inside lockup `(-16.4, 0.0, 18.0)`, hinged `crate_lid` swings `0° -> 92°` | `minY = 0.000 ± 0.02`, `1.15 × 0.56 × 0.62 m` | `>= 1.0 m` walk space east of crate | `[x] 1:1` |
  | `weapon_pistol.glb` | Grip origin `(0, 0, 0)`, `-Z` forward on `RightHand` | `~0.22 m` length | Holstered when `mode=IN_VEHICLE` | `[x] 1:1` |
  | `weapon_crowbar.glb` | Grip origin `(0, 0, 0)`, `-Z` forward on `RightHand` | `~0.62 m` length | Holstered when `mode=IN_VEHICLE` | `[x] 1:1` |
  | `weapon_rifle.glb` | Grip/receiver origin `(0, 0, 0)`, `-Z` forward on `RightHand` | `~0.96 m` length | Holstered when `mode=IN_VEHICLE` | `[x] 1:1` |

- **CC0 Sourcing Table (Poly Haven CC0 1.0):**
  | Asset / PBR | Source URL | License | Target Dir | Art Notes |
  | --- | --- | --- | --- | --- |
  | `service_pistol` | `https://polyhaven.com/a/service_pistol` | CC0 1.0 | `assets/sources/service_pistol` | Semi-auto 9mm handgun; gunmetal slide/barrel (`0.24` metal) vs matte grip polymer |
  | `crowbar_01` | `https://polyhaven.com/a/crowbar_01` | CC0 1.0 | `assets/sources/crowbar_01` | Red painted steel prybar (`#ba322e`, `0.46` satin) with worn metallic chisel tips |
  | `bolt_action_rifle_7_62` | `https://polyhaven.com/a/bolt_action_rifle_7_62` | CC0 1.0 | `assets/sources/bolt_action_rifle_7_62` | Scoped 7.62 rifle pickup/weapon; oiled wood stock vs brushed gunmetal receiver & optic |
  | `wooden_military_crate` | `https://polyhaven.com/a/wooden_military_crate` | CC0 1.0 | `assets/sources/wooden_military_crate` | Interior stash crate; matte weathered timber (`0.78`) + gunmetal latches/hinged lid |
  | `hanging_industrial_lamp` | `https://polyhaven.com/a/hanging_industrial_lamp` | CC0 1.0 | `assets/sources/hanging_industrial_lamp` | Interior ceiling pendant; enamel shade + warm amber emissive bulb (`#ffd699`, `3.4`) |
  | `painted_plaster_wall` | `https://polyhaven.com/a/painted_plaster_wall` | CC0 1.0 | `web/public/assets/textures/painted_plaster_wall` | Matte Art Deco stucco walls (`Diffuse`/`nor_gl`/`arm`, tintable cream/coral submeshes) |
  | `concrete_floor_worn_02` | `https://polyhaven.com/a/concrete_floor_worn_02` | CC0 1.0 | `web/public/assets/textures/concrete_floor_worn_02` | Worn matte lockup slab/plinth (`Diffuse`/`nor_gl`/`arm`, `0.84` rough, cavity AO) |
  | `rusty_painted_metal` | `https://polyhaven.com/a/rusty_painted_metal` | CC0 1.0 | `web/public/assets/textures/rusty_painted_metal` | Heavy security door & trim (`Diffuse`/`nor_gl`/`arm`, slate-blue satin `0.48` w/ edge wear) |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:**
  - Door: `LOCKED (0)` -> `CRACKING (1)` -> `OPEN (2)` / `BREACHED (3)` (padlock `Destructible`: `INTACT -> FALLING -> BROKEN -> REPAIRING` after `24 s`).
  - Crate: `STOCKED/CLOSED` -> `[E]` opens lid (`92°`), grants Rifle + refills ammo -> `LOOTED` -> restocks after `20 s`.
  - Interior Lamp: `WorldClock` reactive (`night > 0.35` defaults ON unless manually toggled via wall switch `[E]`).
- **Player interactions:** `1-4` / `Q` weapons, `LMB`/`F` fire or melee, `G` reload, hold `E` crack lock / tap `E` toggle door, loot crate, flip light switch, enter/exit car.
- **Recovery / edge cases:** Padlock auto-repairs after `24 s` (`broken_hold`), crate restocks after `20 s`, sprint exhaustion hysteresis (`>= 0.20` after draining to `0.0`), zero clipping through locked walls/doorway, all transient sparks decay to `0` in both host `step_world` and client `apply_snapshot`.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Tier 1 (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`):** Add `INPUT_RELOAD=512`, `INPUT_WEAPON_CYCLE=1024`, `INPUT_SLOT_1=2048`, `INPUT_SLOT_2=4096`, `INPUT_SLOT_3=8192`, `INPUT_SLOT_4=16384`.
- **Tier 2 (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):**
  - `TELEMETRY_FLOATS = 54` (`36..53`: `equipped_weapon`, `owned_weapons_mask`, `ammo_in_mag`, `ammo_reserve`, `reload_progress`, `prompt_kind`, `crack_progress`, `door_state`, `crate_looted`, `interior_light_on`, `active_spark_count`, `sfx_shot_pistol_seq`, `sfx_shot_rifle_seq`, `sfx_melee_seq`, `sfx_reload_seq`, `sfx_lock_tick_seq`, `sfx_door_breach_seq`, `sfx_pickup_seq`).
  - `SNAPSHOT_MAGIC = 1343.0`, `SNAPSHOT_INV_OFFSET = 180`, `SNAPSHOT_WORLD_INT_OFFSET = 228`, `SNAPSHOT_FLOATS = 244`.
  - `MESH_STASH_HOUSE = 12.0`, `MESH_SECURITY_DOOR = 14.0`, `MESH_STASH_CRATE = 16.0`, `MESH_WEAPON_PICKUP = 18.0`, `MESH_SPARK = 20.0`.
- **P2P sync:** Reliable `control` events for `pistol_shot`, `rifle_shot`, `melee_swing`, `reload`, `lock_tick`, `door_breach`, `pickup` (single client SFX path); sparks stepped inside `world.apply_snapshot`.
- **Audio & HUD:** Synthesized `InteractionAudio` (pistol, rifle + bolt click, melee whoosh, reload, tumbler lock tick, door breach shatter + clunk, pickup chime). Frosted bottom-right loadout bar (`[1] FISTS`..`[4] 7.62`), contextual `#hud-prompt` with lockpick progress bar, `STAM` label.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- Presets: `low <= 120 / 300k`, `medium <= 200 / 750k`, `high <= 280 / 1.5M` (incl. `lowTwoCar` & `mediumTwoCar`).
- Each `.glb <= 8 MB`; `sim.wasm < 512 KiB`; max SLOC `<= 450` (`<= 300` roots), Blood `cc <= 30`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/interactions/interactions_tests.blood`, updated `character_tests.blood` and `world_tests.blood`.
- **Scenarios:** `web/tests/scenarios/02-interactions-inventory-breach.mjs` (+ regression check on `00-core-sandbox` and `01-playable-character`).
- **2-Phase P2P:** `web/tests/verify-p2p.mjs` (Phase 1 `activeSkids === 0`, pistol fire/reload parity, `clientActiveSparks === 0` decay; Phase 2 car enter/drift/exit + post-exit pos convergence).
