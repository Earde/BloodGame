---
name: bloodgame-feature-loop
description: End-to-end Loop v5.1 First-Pass 8.5+ Feature Factory loop for BloodGame (vehicles, characters/NPCs, weapons/combat, interiors, world props/env, HUD/menus/audio, P2P modes). Stages 1 -> 1.2 (Concept Keyframes + Palette Contract + Vista Closure) -> 1.3 (CC0 Sourcing Scout) -> 1.5 (Blender 5.3 + hard ARM occlusion + Leaf Self-Turntable Micro-Loop + 8-Tile Turntable Critic) -> 2A -> 2B -> 2.2 (Dual Pre-Critics >= 8.0) -> 2.5 (assertBoxInFrame + two-phase P2P) -> 3 -> 4 -> 5 (L0->L1->L2->L3 Polish).
---

# BloodGame — Loop v5.1: First-Pass 8.5+ Feature Factory

Follow these stages in exact order: **`1 -> 1.2 -> 1.3 -> 1.5 -> 2A -> 2B -> 2.2 -> 2.5 -> 3 -> 4 -> 5`** (scoped via the **Feature Classification & Stage Applicability Matrix** in `docs/RECURSIVE_AGENTS.md` §1.1), using the **`D0 -> D1 -> D2 -> D3` recursive delegation protocol** (max depth `3`; **Never-Fill-Context Rule:** any node owning `>= 2` independent assets, `>= 2` independent slices/files, or `> ~200` SLOC across distinct concerns spawns parallel `TypeName: "self"` children with disjoint `OWNED_PATHS`/`FORBIDDEN_PATHS` and compact `<= 25`-line handoffs).

> **Zero Cheating Contract:** `docs/CRITIC_RUBRIC.md` bars are unchanged (`averageScore >= 8.0`, every dimension `>= 7`, `criticalDefects: []`). Never weaken budgets, delete/skip tests, raise SLOC/CC limits, or skip any stage/Critic. Never self-grade.

## Stage 1 — Feature Spec, Reuse-First Audit & Living World Matrix (`docs/features/<slug>.md`)
1. Read `docs/ARCHITECTURE.md` and `docs/CODEBASE_MAP.json` **first** (Reuse-First Audit — see `.agents/skills/bloodgame-architecture/SKILL.md`).
2. Read `docs/references/*.jpg` (all 3 approved Top-1% benchmarks), `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, and `docs/features/_TEMPLATE.md`.
3. Create `docs/features/<NN>-<slug>.md` filling out **every** section:
   - **Feature Classification & Stage Applicability** (`vehicle | character-npc | weapon-combat | architecture-interior | world-prop-env | gameplay-system-ui-audio` — mark Stage 1.5 `N/A` only when zero `.glb` assets are added/changed; list applicable Wave B domains)
   - Reuse-First Audit (exact `sim/core/`, `web/src/engine/`, `assets/scripts/lib/` symbols reused, new slice dirs, disjoint ownership, 1-line composition-root registrations)
   - Living World Depth & Interactivity Matrix (lifecycle states, `WorldClock`/context reactivity, interactions, recovery, zero fake buildings, unique NPC identity)
   - Deep Sub-Slice Decomposition (if multi-system, each sub-slice runs the full loop + all 4 Critics)
   - Two-Tier ABI contract (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`, `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`), hybrid P2P sync, assets, juice/HUD/Web Audio hooks, presets, budgets, and verification pack (Blood tests + 8-tile live-pipeline turntables + 6-frame state-transition filmstrip).
4. Set status to `In Build`.

## Stage 1.2 — Visual & Spatial Blueprint, Palette Contract & Concept Keyframes (`D1` Planner — when visual/spatial/HUD changes)
Spawn **`D1: Art Direction & Spatial Planner`** (`docs/RECURSIVE_AGENTS.md` §7.1) before building assets or scene code to lock:
- **Feature Concept Keyframes (`docs/features/<NN>-<slug>/refs/`):** Generate 2–3 style-locked Concept Keyframes via `image-generator` (`ref-hero.jpg`, `ref-detail.jpg`, `ref-overview.jpg`) anchored to `docs/references/` Stylized PBR craft. Together with `docs/references/ref-01..03.jpg` (**Global Craft, Lighting & Material Bar**), these form the **Feature Composition & Archetype Bar** for Turntable/Pre-/Quad Critics.
- **Canonical Palette Contract:** Write the feature's canonical material slice into **`assets/material-palette.json`** (dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, texel density `256 px/m`).
- **Vista & Density Closure Rule:** Zero dead-straight road cutoffs, zero bald end-mounds, and zero barren terrain slabs; enclose sightlines with curved/terraced civic & natural ensembles while keeping **100% Zero Fake Buildings** (every building genuinely enterable/interactive), OR seal interiors with real walls, ceiling, and framed windows.
- **Hero Subject Illumination Check** (outdoor sun azimuth OR interior key light) and **3-Shot Framing Matrix** (`01-hero-3quarter`, distinct `02-closeup-detail` / `02-chase-action`, `03-overview`) with `assertInFrame(...)` anchor targets.
- Applicable Ensemble/Dressing plan (separate tintable walls vs untinted trim/pilasters & recessed parallax glazing, interior furniture, organic props/foliage, character/weapon silhouettes, night emissive rhythm, or HUD hierarchy).
- Collider-to-GLB anchor table (1:1 Blood collider bounds ↔ GLB dimensions, `minY` contact/pivot, doorway widths, **`>= 0.45 m` navigable clearance** for whichever actor traverses the space) and per-preset draw-call budget plan (`low <= 120`, `medium <= 200`, `high <= 280`; `<= 4–6` material groups per architectural GLB).

## Stage 1.3 — CC0 Sourcing Scout *(skip only if zero `.glb` assets added/changed)*
Before writing **any** Blender `.py` builder, run:
```powershell
node assets/scripts/search_cc0_assets.mjs "<query>"
```
Record a **CC0 Sourcing Table** inside `docs/features/<NN>-<slug>.md` listing every candidate/adopted model, PBR set, and HDRI (source URL, license, target file, fallback rationale). **Zero blind `bmesh` hero props, vehicles, characters, or foliage.**

## Stage 1.5 — Blender 5.3 Stylized PBR Asset Pipeline, Leaf Self-Turntable Micro-Loop & Hard 8-Tile Turntable Critic *(skip only if zero `.glb` assets added/changed)*
1. Read `.agents/skills/bloodgame-art-asset/SKILL.md` and `docs/ART_BIBLE.md` §5.1.
2. Declare selected CC0/CC-BY models, HDRIs, and PBR textures from the Stage 1.3 table in `assets/manifest.json` and fetch via `node assets/scripts/fetch_cc0_assets.mjs`.
3. Delegate modular Blender 5.3 slice builders **recursively** (`D0 -> D1 Asset Domain Leads -> D2/D3 single-asset micro-specialists`, `TypeName: "self"`):
   - Require `make_beveled_box`, `make_bmesh_beveled_box`, `rounded_rect_pts`, `apply_bevel_and_weighted_normals` (`WEIGHTED_NORMAL` `FACE_AREA`, Blender 5.3 safe — NO `use_auto_smooth`), `bake_ao_cavity_height_vcol` (`COLOR_0`: `R=AO`, `G=curvature`, `B=height`), `transfer_dome_normals` (foliage), `downscale_scene_images(max_dim=1024)`, `export_lod1_glb`, `wire_gltf_occlusion` (**hard-required** by `verify-assets.mjs` on all ARM/ORM materials), `make_clearcoat_paint_mat(coat_weight=1.0)`, `pack_rgba_png`/`load_image_np` (`texture_utils.py`), dielectric Fresnel glass, `assets/material-palette.json`, and L0 signage glyph legibility checks.
   - Enforce material-merging draw-call discipline (`<= 4–6` material groups per architectural GLB; static hardware baked/joined into existing slots for `0` extra draw calls), separate tintable wall submeshes from untinted trim/pilasters/awnings, and recessed dark reflective glazing over real interior depth.
   - **Leaf Self-Turntable Micro-Loop (`D2/D3`):** Each asset leaf runs `--only <file.glb>`, `verify-assets.mjs --asset <file.glb>`, **AND** 8-tile `verify-turntable.mjs --asset <file.glb>` (`front34, side + 1.8m scale bar, rear34, closeup, night, top34, clay, roughness`), visually inspects its own 8 tiles via `read_file` against both `docs/references/` and `docs/features/<NN>-<slug>/refs/`, and performs **up to 2 micro-refinements** *before* bubbling up to `D1`.
   - `D1` Leads verify all domain assets pass occupancy/clip/crush checks and inspect the domain's 8-tile sheets; `D0` Integrator registers 1-line entries in `assets/scripts/build_all_assets.py` `BUILDERS` dict once after all child agents return.
4. Run full `node web/tests/verify-assets.mjs`, `node web/tests/test-verify-assets.mjs`, `npm --prefix web run build`, and **8-tile live-pipeline** `node web/tests/verify-turntable.mjs`.
5. **Hard Stage 1.5 Flat Fresh-Context Turntable Critic (`TypeName: "research"`, spawned directly by `D0`):** Grade every 8-tile `web/test-artifacts/turntables/*.png` side-by-side against `docs/references/` (Global Craft Bar) and `docs/features/<NN>-<slug>/refs/` (Feature Bar). **Every asset must score `>= 8.0 / 10` with zero critical defects** before Stage 2A.

## Stage 2 — Two-Phase Locked LookDev (`Stage 2A -> Stage 2B`)
Read `.agents/skills/bloodgame-lookdev/SKILL.md`, `docs/SHADER_COOKBOOK.md`, and `docs/RECURSIVE_AGENTS.md`. **Composition roots (`sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`) are locked until all leaf agents return.** Every `D1` Lead fans out to `D2`/`D3` micro-specialists (`<= 250` SLOC, 1–2 files each) whenever holding `>= 2` independent slices/files or `> ~200` SLOC across distinct concerns.

1. **Stage 2A — Blood Sim (Wave A) + Atmosphere/Lighting/Calibration & Clay Spatial Lock (FIRST):**
   - **`D1 Blood Sim & P2P Lead`** (`sim/game/slices/<name>/*`, `sim/game/world/*`, `sim/game/ffi/wasm_exports.blood`, `web/src/engine/{wasm,net}.ts`, `web/src/slices/<name>/audio.ts`): reuse `sim.core` (`deps: []`, `caps: []`), update both sides of Tier 2 ABI (incl. `BASE_TELEMETRY_FLOATS` & `wasm_exports.blood` smoke-test array sizes), step transient client particles inside `world.apply_snapshot`, enforce `@budget(max_heap_allocs: 0)`, write sibling `*_tests.blood`.
   - **`D1 Atmosphere / Lighting / Grade Lead`** locks `06-calibration.png`, **`clay` AOV** (`aov-modes.ts`), `heroLighting.heroShadowBuried === false`, sun azimuth/elevation, `AgX` + cobalt `N8AO` + sRGB `SMAA` + unclamped PMREM (+ `createInteriorEnvTexture`), `atmosphere.ts` height fog/Mie, `csm.maxFar` (`120m` medium / `160m` high), `createLocalLightManager` `setMaxActive` (`6` medium / `10` high), `Bloom` (`DEFAULT_BLOOM_THRESHOLD = 2.10`, floor `>= 1.50`), `LUT3D`, and **distinct hero/action cameras**. Freeze this baseline before Stage 2B!
2. **Stage 2B — Parallel Material, Env, Arch/Props, Hero Subject, Water, VFX & HUD Leads (against FROZEN lighting/exposure/LUT):**
   - Spawn **only the applicable subset** of disjoint `D1` Leads — **do NOT tweak frozen lighting/exposure/LUT knobs in Stage 2B** (stop changing 10 knobs at once!):
     - **Materials & Environment Lead** (`loadPbrSet` resolution/ext options; `surface-patches.ts`: `applyVertexAoWearPatch`, `applyWorldWeatheringPatch`, `applyWetAsphaltPatch`, `applyStylizedFoliagePatch`, `applyParallaxWindowPatch`, `applyWrapDiffusePatch`; foliage placement; vista & density closure).
     - **Interactive Architecture & World Props Lead** (enterable buildings, doors, furniture, destructibles, collider-to-GLB alignment, `local-lights.ts`, `decals.ts`).
     - **Hero Subject & Close-Up Craft Lead** (vehicle/character/NPC/weapon/landmark PBR separation, rigging, close-up polish).
     - **Water, VFX, HUD & LookDev Capture Lead** (`water.ts`, `vfx-atlas.ts`, NaN-safe GLSL, zero dead uniforms, `hud.ts`, `getLookDevSubject?.()`).
3. **`D0` Integrator Wiring (single owner):**
   - Wire 1-line registrations in `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, and `assets/scripts/build_all_assets.py` (keep every root `<= 300` SLOC).
   - Regenerate structural map: `npm --prefix web run map`.
   - Run `node web/tests/verify-resources.mjs && node web/tests/test-verify-resources.mjs && npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev`.

## Stage 2.2 — MANDATORY Dual Fresh-Context Visual Pre-Critics *(when visual/spatial/HUD output changes)*
`D0` spawns **both** flat fresh-context `TypeName: "research"` Pre-Critics in parallel (`docs/RECURSIVE_AGENTS.md` §7.4–7.5) inspecting `ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, and `metrics.json` (`referenceMetrics`, **`heroLighting`**, **`roughnessAov.stdDev`**, **`zoneHistogram`**, **`cameraDistinctness`**, **`calibration`**, `clippedWhiteRatio`, `crushedBlackRatio`, `upperBandJumpCount`) plus any feature scenario PNGs:
- **`Pre-Critic A: Composition, Framing & Closure`** — checks Vista & Density Closure (zero dead-straight cutoffs / bald end-mounds / barren slabs), distinct Shot 2 framing, navigable clearance (`>= 0.45 m`), and UI clarity.
- **`Pre-Critic B: Materials, Lighting & Hero Craft`** — checks `heroShadowBuried === false`, `roughnessAov.stdDev >= 0.12`, multi-material tint & parallax glazing separation, packed ORM scalar guards, and archetype-matched close-up craft.

**Exit rule:** Both must return **`PASS >= 8.0/10`** (aligned with Stage 4) **AND** hard-passing `metrics.json` (`heroShadowBuried: false`, `roughnessAov.stdDev >= 0.12`, `zoneHistogram`, `cameraDistinctness`, `calibration` spheres) with zero structural defects before Stage 2.5/3. *(Stage 2.2 never replaces the Stage 4 Quad Critics.)*

## Stage 2.5 — Scenario & P2P Verification Lead
Spawn **`D1: Scenario & P2P Verification Lead`** (`web/tests/scenarios/<NN>-<slug>.mjs` & `web/tests/verify-p2p.mjs`):
- Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames with dedicated `48px` footer bar), and `05-baseline-compare.png`.
- Assert real relative deltas (`assertDeltaGreater`), **8-corner `assertBoxInFrame(...)` framing checks**, two-phase P2P checks (`zeroAccidentalDriftBreaks` + live interactions + audio parity + client particle decay `activeSparks === 0`), audio telemetry, preset budgets (incl. `lowTwoCar` & `mediumTwoCar`), and `0` console/WebGL/request/glTF errors.

## Stage 3 — Technical Gate (14 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 14 steps** (incl. Step 1 `verify-architecture.mjs` + `test-verify-architecture.mjs`, Step 4 `verify-assets.mjs` + **`test-verify-assets.mjs`**, Step 5 `verify-resources.mjs` + **`test-verify-resources.mjs` & static GLSL/`nondeterministic-slice-clock` safety**, Step 7 `blood lint` + `--dead`, Step 11 **8-tile live-pipeline** `verify-turntable.mjs`, and Step 14 `verify-scenarios.mjs` w/ `assertInFrame`). **Never** weaken budgets, delete/skip tests, add `@ts-ignore`, or silence lints.

## Stage 4 — Independent Flat Fresh-Context QUAD Critics (Zero Overlap)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md` §8 and `docs/RECURSIVE_AGENTS.md` §6: `D0` invokes **four brand-new flat fresh-context subagents in parallel** (`TypeName: "research"`, zero build history, never nested under a `D1` Lead):
1. **`Visual Director Critic`** — reads Two-Tier Bar (`docs/references/*.jpg` Global Craft Bar + `docs/features/<NN>-<slug>/refs/*.jpg` Feature Composition Bar) first + LookDev triptych/AOV/night/closeup/calibration/metrics + ALL 8-tile turntables + ALL gameplay PNGs.
2. **`Gameplay, P2P & Performance Critic`** — determinism, P2P convergence & audio parity, FPS/VRAM/draw presets, CSM/cobalt `N8AO`/`AgX`/`LUT3D`/sRGB `SMAA` & `chainOnBeforeCompile` safety, Web Audio hooks, `assertInFrame` & test rigor.
3. **`Living World & Interactivity Critic`** — `docs/LIVING_WORLD.md`, lifecycle states, `WorldClock` reactivity, unique identity, zero fake buildings, filmstrip proof.
4. **`Architecture & Reuse Critic`** (fast, text-only — NO screenshots!) — `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, changed files.

**Pass Gate (unchanged):** ALL 4 Critics return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Serialized Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`, Max 3 Rounds) + No-Band-Aid Rule
- **If ALL 4 Critics PASS:** Update spec status to `Approved`, present all 4 Critic scores + artifact links, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If ANY Critic FAILS (Round 1..3):**
  1. **Tag every `requiredFix` with ONE layer owner:** `L0` (Blender/UV/Bake) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
  2. **No-Band-Aid Rule:** `L0` defects **MUST** edit Blender `.py` + re-run `--only` / `--asset` **8-tile** live-pipeline turntable — **never** patched with TS material overrides.
  3. **Execute strictly bottom-up (`L0 -> L1 -> L2 -> L3`)** so polish rounds converge monotonically without whack-a-mole oscillations. Generate automatic **`before | after` diff strips** after each layer pass.
  4. Every Polish Lead runs `verify-architecture.mjs`, `verify-resources.mjs`, `test-verify-resources.mjs`, `npm --prefix web run typecheck`, and `npm --prefix web run lookdev` (plus 8-tile `--asset` turntable for `L0`) and returns a `<= 25`-line handoff.
  5. `D0` re-runs Stage 2.2 Dual Pre-Critics if visual/lighting structure changed, runs `npm --prefix web run map` (if structure/exports changed) and full `pwsh -File verify.ps1`, then spawns **4 brand-new flat fresh-context** Critics.
- **After 3 failed rounds:** Stop looping, keep `verify.ps1` green, and escalate with all rounds' Critic JSON verdicts and artifact links.
