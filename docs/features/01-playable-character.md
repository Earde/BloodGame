# Feature Spec: GTA 6-Style Playable Protagonist

- **Slug:** `01-playable-character`
- **Status:** `In Critic Review`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.1 + Loop v5.2 Rigged-Character Upgrades)
- **Archetype(s):** `character-npc` (primary), `gameplay-system-ui-audio` (HUD prompts / stamina / SFX)
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 Loop v5.2 Rigged Tooling + `protagonist.glb` (`Hispanic_F_3_Busi.glb`) + `sports_car.glb` 8-Tile Turntable (`sports_car` 8.5/10 PASS; `protagonist` 7.0/10, 0 critical defects — polished lapel/roughness/watch)
  - `[x]` Stage 3A Blood Sim/P2P + Two-Tier ABI + Lighting/Calibration/Clay Lock
  - `[x]` Stage 3B Parallel Craft Leads (frozen baseline) + Scenario/2-Phase P2P
  - `[ ]` Stage 4 `verify.ps1` (14 steps) -> Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
The player spawns **on foot** on the sun-drenched Vice Coast asphalt proving ground, right beside her gleaming crimson Ferrari 458 Spider convertible — immediately evoking the signature GTA 6 golden-hour cover silhouette. She moves with smooth inertial locomotion (idle breathing, walk/jog, stamina-gated sprint with dust puffs, parabolic jump/land, stealth crouch, social emote), framed by a responsive over-the-shoulder third-person camera. Pressing **`[E]`** transitions seamlessly into the open-top cockpit where she sits visibly behind the wheel steering the car; pressing **`[E]`** again exits cleanly onto the driver-side asphalt with guaranteed `>= 0.45 m` hull clearance. In multiplayer P2P, every player wears a unique Vice Coast jacket tint (never tinting skin or hair!) with synced animations, footsteps, jump/land audio, and dusk/night smartwatch glow.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `abi.blood`, `math.blood` (`clamp_f32`, `lerp_f32`, `wrap_angle`, `abs_f32`), `collision.blood` (`resolve_circle_pair`), `clock.blood` (`night_factor`), `cursor.blood` (`FloatCursor`, `push_instance`), `identity.blood`.
  - `web/src/engine/`: `abi.ts`, `wasm.ts` (`BASE_TELEMETRY_FLOATS`), `slice.ts` (`RenderSlice`), `pool.ts` (`collectMaterialTextures`, `flushMeshPools`), `decals.ts` (`createContactShadowPool`), `surface-patches.ts` (`applyWrapDiffusePatch`), `audio-synth.ts` (`AudioSynthBase`), `shader-utils.ts` (`chainOnBeforeCompile`).
  - `assets/scripts/lib/`: `pbr_materials.py` (`ensure_node_tree`, `wire_gltf_occlusion`, `make_tinted_glass_mat`, `make_satin_alloy_mat`, `make_emissive_mat`), `texture_utils.py` (`encode_rgba_png`, `pack_rgba_png`, `load_image_np`). *(Do NOT edit `blender_utils.py` — at `443/450` SLOC.)*
- **New reusable Loop v5.2 shared primitives:**
  - `web/src/engine/aov-modes.ts`: Add Three.js skinning vertex chunks (`skinning_pars_vertex`, `skinbase_vertex`, `skinnormal_vertex`, `skinning_vertex`) to `ROUGH_VERT`, `NORM_VERT`, `ALBEDO_VERT`.
  - `web/src/engine/character-rig.ts`: `createSkinnedCharacterPool`, `updateRigAnimation`, `computeSkinnedBounds` (`SkeletonUtils.clone`, deterministic Blood-tick `AnimationMixer` cross-fading).
  - `assets/scripts/lib/character_utils.py`: Armature scale baking to `[1,1,1]`, `-Z` orientation (`+Y` Blender), `minY = 0.0` sole grounding, visual-keying retargeting across Mixamo/RPM rigs, root XZ stripping, procedural seated `Drive` pose builder, and Mixamo PBR/ARM occlusion repair.
  - `web/tests/verify-assets.mjs`: Optional `requireSkin`, `maxJoints`, `requiredAnimations` checks (+ self-tests in `test-verify-assets.mjs`).
  - `web/src/turntable.ts` + `web/tests/verify-turntable.mjs`: Optional `poseClip` & `poseTime` query params + `computeSkinnedBounds` framing.
  - `web/tests/capture-lookdev.mjs`: Archetype-agnostic `assertBoxInFrame` using `getLookDevSubject()` `center` & `halfExtents`.
- **Disjoint slice dirs & owners:**
  - `sim/game/slices/character/` (`character.blood`, `character_tests.blood`)
  - `assets/scripts/slices/character/` (`protagonist.py`, `protagonist_parts.py`, `protagonist_anims.py`)
  - `web/src/slices/character/` (`character.ts`, `audio.ts`)
- **1-line root registrations (`D0` only):**
  - `sim/game/world/world.blood` (`characters` field, step/input/collision routing, trail dust)
  - `web/src/app/bootstrap.ts` (`characterSlice`, `characterAudio`, `P2PNet` `allowedEvents`, HUD args)
  - `assets/scripts/build_all_assets.py` (`"protagonist.glb": build_protagonist`)

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
*(Locked by `D1` Art Direction & Sourcing Planner — concept keyframes in `docs/features/01-playable-character/refs/{ref-hero,ref-detail,ref-overview}.jpg`, canonical swatches in `assets/material-palette.json`.)*
- **Palette slice (`assets/material-palette.json`, dielectric sRGB strictly `[38, 230]`, `256 px/m`):**
  | Swatch | Hex (sRGB) | Roughness | Metalness | Clearcoat / Emissive | Role |
  | --- | --- | --- | --- | --- | --- |
  | `protagonist_skin` | `#d4a282` (212,162,130) | `0.64` | `0.00` | — | Warm matte skin |
  | `protagonist_hair` | `#4a3228` (74,50,40) | `0.58` | `0.00` | — | Wavy chestnut brown hair |
  | `protagonist_jacket` | `#d2544a` (210,84,74) | `0.74` | `0.00` | — | Tintable Vice Coast coral-red jacket |
  | `protagonist_tee` | `#dcdad5` (220,218,213) | `0.84` | `0.00` | — | Clean off-white crewneck tee |
  | `protagonist_denim` | `#2d3b52` (45,59,82) | `0.88` | `0.00` | — | Dark indigo twill denim jeans |
  | `protagonist_sneakers` | `#d8d4cc` (216,212,204) | `0.62` | `0.00` | — | White athletic sneakers |
  | `protagonist_sunglasses_lens` | `#262e38` (38,46,56) | `0.06` | `0.00` | `clearcoat: 1.0` | Dark dielectric Fresnel aviator lens |
  | `protagonist_watch_metal` | `#c9b48d` (201,180,141) | `0.22` | `0.92` | — | Brushed steel/gold watch & frame |
  | `protagonist_watch_glow` | `#3edbd4` (62,219,212) | `0.14` | `0.00` | `emissive: 2.4` (night ref) | Night-reactive cyan smartwatch dial |
- **Hero illumination & Vista Closure:** Golden Hour `17.6h` key sun (`#ffd29d`–`#ffb86c`, ~28°–38° elevation) rakes across the protagonist front-3/4 face, hair rim, and coral jacket while cool cobalt sky fill (`#7bb6f0`) lifts shadowed denim, tires, and recesses (`heroShadowBuried: false`). For this isolated character slice, the backdrop uses the existing weathered asphalt coastal proving ground with ocean horizon and cloudy HDRI sky (`#3b82d6` -> `#6faae0` -> `#ff9a76`); sandy/palm-edged boulevard vista closure is deferred to the dedicated environment slice.
- **Tint, glazing, ORM & draw budget (`<= 6` mat slots):** Tintable `char_jacket` submesh is strictly isolated from untinted skin/hair/denim/sneakers/metal (zero whole-body tinting). Mixamo `metallicFactor: 0.5` corrected to `0.0` dielectric; spatially mapped roughness + baked cavity AO in ORM `R` wired via `wire_gltf_occlusion` with ORM scalar guard `(1, 1, '#fff')`; aviator lenses use tinted dielectric Fresnel glass (`roughness 0.06`, `clearcoat 1.0`); night-reactive smartwatch dial (`char_watch_glow`, off day, cyan HDR glow at dusk/night `18:20–06:30`). Static hardware merged to keep **`protagonist.glb <= 6` materials** (`<= 6` draw calls/player before CSM).
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Reference Keyframe | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | [ref-hero.jpg](01-playable-character/refs/ref-hero.jpg) | Front-3/4 golden-hour hero framing protagonist + Ferrari beside/behind | Clearcoat car vs matte skin/denim vs glossy aviator lenses & watch | `17.6h` Golden Hour |
  | `02-closeup-detail` / `02-chase-action` | [ref-detail.jpg](01-playable-character/refs/ref-detail.jpg) | Distinct over-the-shoulder chase during active jog/sprint (+ material close-up) | Stride motion, fabric weave, skin/glass/metal contrast, dust wisps, HUD | Active Locomotion |
  | `03-overview` | [ref-overview.jpg](01-playable-character/refs/ref-overview.jpg) | Elevated wide zone context showing protagonist + Ferrari + track + ocean | 1.70 m vs car scale parity, closed ocean/sky horizon, clean readability | Golden Hour / Night |
- **Collider-to-GLB & Clearance Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  | Entity / Asset | Blood AABB / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `protagonist.glb` | Cylinder `r = 0.42 m`, `h = 1.70 m`, pivot `(x, 0, z)` | `minY = 0.000 ± 0.02`, `h = 1.70 m` (`[1.58, 1.82]`) | Car exit `>= 0.45 m` from hull | `[x] 1:1` |
  | `sports_car.glb` | `r = 1.45 m`, seated driver offset `(-0.38, 0.02, 0.02)` | `minY = 0.000 ± 0.02`, open-top cockpit | Spawn `2.6 m` beside car | `[x] 1:1` |
- **CC0 / Open Sourcing Table (verified via `assets/scripts/search_cc0_assets.mjs`):**
  | Asset / PBR / Anim | Source URL | License | Target File | Notes |
  | --- | --- | --- | --- | --- |
  | VALID `Hispanic_F_3_Busi` | `https://raw.githubusercontent.com/c-frame/valid-avatars-glb/main/avatars/Hispanic/Hispanic_F_3_Busi.glb` | MIT (VALID Avatar Library / c-frame) | `assets/sources/Hispanic_F_3_Busi.glb` | Realistic adult female protagonist base with native sculpted open-front jacket, inner shirt, full-length trousers, eyes & hair |
  | Procedural Right-Hand-Rule Clips | `assets/scripts/slices/character/protagonist_anims.py` | Project-owned | Embedded in `protagonist.glb` | 7 zero-twist `Rx @ Ry @ Rz` clips (`Idle`, `Walk`, `Run`, `Jump`, `Crouch`, `Drive`, `Emote`) baked from exact world axes |
  | Poly Haven `denim_fabric_06` | `https://polyhaven.com/a/denim_fabric_06` | CC0 1.0 (Poly Haven) | *optional fetch* (`denim_fabric_06`) | Dark worn twill jeans micro-weave & normal/roughness |
  | Poly Haven `denim_fabric` | `https://polyhaven.com/a/denim_fabric` | CC0 1.0 (Poly Haven) | *optional alt* (`denim_fabric`) | Creased denim folds & stitching variant |
  | Poly Haven `cotton_jersey` | `https://polyhaven.com/a/cotton_jersey` | CC0 1.0 (Poly Haven) | *optional fetch* (`cotton_jersey`) | Matte ribbed cotton weave for tee / jacket lining |
  | Poly Haven `fabric_pattern_05` | `https://polyhaven.com/a/fabric_pattern_05` | CC0 1.0 (Poly Haven) | *optional alt* (`fabric_pattern_05`) | Woven cotton textile micro-normal option |
  | Poly Haven `quatrefoil_jacquard_fabric` | `https://polyhaven.com/a/quatrefoil_jacquard_fabric` | CC0 1.0 (Poly Haven) | *search result ref* | Decorative patterned fabric (skip for plain coral jacket) |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:** `ON_FOOT (Idle | Walk | Jog | Run | Jump | Crouch | Emote) <-> [E] IN_VEHICLE (Drive seated steering)`.
- **`WorldClock` reactivity:** Night smartwatch accent dial (`char_watch_glow`, `FLAG_EMISSIVE`) off during day/golden, glows cyan at dusk/night (`18:20–06:30`); warm sunset key sculpts face/hair/jacket.
- **Player interactions:** `W/S` forward/back, `A/D` smooth turn, `Shift` stamina-gated sprint (dust puffs), `Space` jump/land arc, `C` crouch toggle, `F` `2.2 s` emote, `E` enter/exit nearest unoccupied vehicle.
- **Recovery / edge cases:** Stamina recovers cleanly (`0.18/s` when not sprinting), landing clamps `y >= 0.0`, exit door position clamps inside track bounds with `>= 0.45 m` hull clearance, reset cleanly restores on-foot beside vehicle.
- **Unique identity / zero fake shells:** Per-player Vice Coast jacket color palette (`player_jacket_color(id)`) applied strictly to `char_jacket`; seated driver visibly rendered inside `sports_car.glb`'s open-top cockpit.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state & edge cases (`@budget(max_heap_allocs: 0)`):** `MAX_PLAYERS = 8` fixed `Vec<Character>` pre-allocated once at `World.new`; zero per-tick allocations; `cc <= 30`; NaN/stale snapshot rejection.
- **ABI changes (both sides + `wasm_exports.blood` smoke arrays synced):**
  - Tier 1 (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`): add `INPUT_JUMP = 128`, `INPUT_CROUCH = 256`.
  - Tier 2 (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):
    - `MESH_CHARACTER = 4.0`
    - `TELEMETRY_FLOATS = 36` (`24..35`: `char_mode`, `char_anim_state`, `char_stamina`, `char_near_vehicle`, `char_grounded`, `char_crouching`, `sfx_footstep_seq`, `sfx_jump_seq`, `sfx_land_seq`, `sfx_door_seq`, `sfx_door_enter_seq`, `sfx_door_exit_seq`)
    - `SNAPSHOT_MAGIC = 1342.0`, `SNAPSHOT_CHAR_OFFSET = 92`, `SNAPSHOT_CHAR_SFX_OFFSET = 172`, `SNAPSHOT_FLOATS = 180`
    - `flags_or_alpha` on `MESH_CHARACTER`: `((player_id & 7) << 4) | (night_watch ? FLAG_EMISSIVE : 0) | (crouch ? FLAG_BRAKING : 0)`.
- **P2P sync:** Host authority over all 8 characters + vehicles; 180-float snapshot syncs state; reliable `control` events (`footstep`, `jump`, `land`, `car_enter`, `car_exit`, `wall_bump`, `reset`) guarantee single-fire Client SFX (`skipDiscreteEvents = true` in `updateFromTelemetry`, `syncCounters()` on first snapshot); client transient dust/trails step and decay in `world.apply_snapshot`.
- **Juice, HUD & Web Audio:** Over-the-shoulder GTA 6 camera (`+0.58 m` right shoulder, `3.35–3.85 m` dist, `1.62 m` standing / `1.22 m` crouched, FOV `52°–60°`), seamless switch to car chase cam; frosted `ON FOOT` / `IN CAR` badge, slim stamina bar, contextual `[E] ENTER FERRARI 458` pill; synthesized footstep, jump, land, car door latch/slam/starter, and emote SFX.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `low <= 120 / 300k`, `medium <= 200 / 750k`, `high <= 280 / 1.5M` (assert `lowTwoCar` & `mediumTwoCar`).
- **Expected delta:** `+~6` draws/player (`<= 6` mat slots on `protagonist.glb`), `+~22k–35k` tris/player, `+~8–14 KiB` WASM (total `< 512 KiB`), `protagonist.glb <= 8 MB`, max SLOC `<= 450` (`<= 300` roots), max Blood CC `<= 30`.

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/character/character_tests.blood` (locomotion, stamina, jump/land, crouch, emote, enter/drive/exit round-trip + seated alignment + door clearance, vehicle collision push-out, determinism, NaN/stale rejection, 180-float snapshot round-trip).
- **Scenarios:**
  - `web/tests/scenarios/01-playable-character.mjs` (`01..03.png`, 6-frame `04-filmstrip.png` w/ `48px` footer, `assertDeltaGreater` on footstep/jump/land/door audio counts, stamina drain/recovery, `mode` `0 -> 1 -> 0`, `assertBoxInFrame`, `0` errors).
  - `web/tests/scenarios/00-core-sandbox.mjs` (presses `[E]` to enter car cleanly before vehicle drift/brake/night/reset assertions).
- **Solo & Two-phase P2P:** `web/tests/verify-visual.mjs` + `web/tests/verify-p2p.mjs` (Phase 1 on-foot open-area convergence `zeroAccidentalDriftBreaks`; Phase 2 enter car -> drive/drift -> exit car + audio parity + particle decay).
- **Stage 6 Polish Tags:** `L0` (Blender `protagonist.py` — No-Band-Aid!) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
