# BloodGame — Flow Retrospective Ledger (Self-Evolving Meta-Loop)

> Append-only record of **Stage 7** Meta-Loop learnings. Every completed v6.0+ round must add one concise entry documenting what failed, why the pipeline missed it, and which concrete gate/skill/rubric was upgraded before the next round starts.

---

## Round 0 — Loop v5.5 → Loop v6.0 (Performance, Realism & Recursive DAG Overhaul)
**Date:** 2026-12-31
**Trigger:** Direct user review of live deployed build (`https://bloodgame.eardelb.workers.dev`).

### Findings (Root Causes)
1. **`low` preset looked unacceptable:** Disabled shadows, post-FX, clearcoat, and ground pools, while keeping the same harsh geometry — creating a broken-looking visual tier nobody wants to play.
2. **`medium` (~50 FPS) & `high` (~20 FPS) lagged on strong laptop GPUs:**
   - `preserveDrawingBuffer: true` forced full-frame framebuffer copies every frame instead of zero-copy DXGI flip-discard swapchains.
   - `N8AO` ran with `transparencyAware: true` on `high` (2 extra full-res `HalfFloat` render targets + 2 extra full scene passes per frame!) and `16/8` AO/denoise samples.
   - `CSM` used `3` cascades × `2048×2048` + `PCFSoftShadowMap` (9-tap software filter) on `high`.
   - DPR cap was `1.5` (`medium`) / `2.0` (`high`), multiplying fragment shader pixel count up to 2.25×–4× on laptop Retina/HiDPI displays.
   - `*_lod1.glb` variants were only active on `low` — `medium` and `high` rendered full-detail hero meshes even on distant hillside palms and skyline buildings.
   - `water.ts` ran 12 wave sinusoids + 6 FBM sinusoids per ocean pixel even near the horizon.
3. **Weak visual realism passed Loop v5.5 Critics (`>= 8.0`):**
   - `backdrop.ts` used 4-quad Canvas-2D cross-card bushes (`buildDuneShrubGeo`) and perturbed dodecahedron rocks (`buildLimestoneOutcropGeo`).
   - Districts repeated identical building GLBs with tint swaps instead of distinct architectural silhouettes.
   - No dedicated **Animation / VFX / Tactile Game Feel** Critic existed — flat cones/billboards and stiff animations slipped through static screenshot reviews.
   - No **Recursive Feature-Explosion DAG** existed — asking for one feature didn't automatically expand missing prerequisites (e.g., vehicle ecosystem when adding car boarding).

### Concrete Flow & Architecture Upgrades Applied
1. **Retired `low` preset completely** (`QualityTier = 'medium' | 'high'`); removed `LOW` HUD button; `?quality=low` safely falls back to `medium`.
2. **Engine 60+ FPS fixes:**
   - `preserveDrawingBuffer` enabled only under `navigator.webdriver`.
   - `N8AO`: `autoDetectTransparency = false` + `transparencyAware: false` (**critical N8AO bug:** its Proxy setter only cleared `autoDetectTransparency` when `oldProp !== value`, so `false -> false` was a no-op and `render()` silently re-enabled `transparencyAware = true` every boot, costing `+17` draws, `+10.55 MB` VRAM at 720p, and 2 extra full-res `HalfFloat` passes + full `scene.traverse()` every frame!), `halfRes: true`, `6/3` samples (`medium`), `10/4` (`high`).
   - `CSM`: `2` cascades (`2×1024` `medium`, `2×1536` `high`), `PCFShadowMap` on both tiers.
   - DPR caps: `1.15` (`medium`), `1.5` (`high`).
   - Continuous distance-based **`LOD0 -> LOD1`** switching across boulevard, furniture, skyline, fuel, vehicle, and traffic slices (+ `bgPalmPools` now share `palmLod1Pools`).
   - Tightened PointLight caps to `medium <= 4`, `high <= 6` (enforced in `arch-checks.mjs`).
   - Optimized `water.ts` fragment shader (`3` FBM waves, `4+4` analytic wave normal layers with horizon `detailFade > 0.32` skip).
3. **Built Loop v6.0 Recursive DAG & Scheduler:** `docs/FEATURE_GRAPH.json` + `scripts/feature-graph.mjs` + `web/tests/test-feature-graph.mjs` wired into Step 1/14 of `verify.ps1`.
4. **Upgraded Critics to 5-Critic Panel** (`docs/CRITIC_RUBRIC.md`): added Critic 2 (**Animation, VFX & Tactile Game Feel**) and anti-clone / anti-Canvas-bush / unexpanded-prerequisite auto-fail triggers.
5. **Documented 100-player zero-cost P2P cell-sharding architecture** (`docs/P2P_100_ARCHITECTURE.md`) and **Self-Evolving Meta-Loop** (`docs/META_LOOP.md`).

### Next Round Entry Point
- `F07-organic-foliage-and-terrain-props` (`ready`, priority 1): replace Canvas-2D cross-card bushes & dodecahedron rocks with sculpted CC0 3D foliage/boulders + wind sway + bullet/vehicle reactivity + LOD1.

---

## Round 0.5 — Loop v6.0 → Loop v6.1 (Context Overflow & Multi-Layer Recursive Feedback Overhaul)
**Date:** 2026-12-31
**Trigger:** Repeated context compaction and agent degradation from overly broad single-agent scopes and one-way prose handoffs.

### Findings (Root Causes)
1. **Context bloat on Coordinator & Leads:** Agents repeatedly read full `docs/CODEBASE_MAP.json` (~50 KB) and multiple large specs/files instead of minimal scoped slices.
2. **Oversized leaf scopes:** Fan-out only triggered at `>= 2` files / `~200` SLOC with no programmatic `NEEDS_SPLIT` recursion loop, so agents kept absorbing work until output quality degraded.
3. **One-way prose handoffs:** Lessons, reuse gaps, and `L0..L3` defects did not persist in a structured multi-layer ledger across compactions or reach sibling leaves and Stage 7 automatically.

### Concrete Flow & Infrastructure Upgrades Applied
1. **Disk-backed Context Bus (`scripts/context-bus.mjs` + `.bloodgame/runs/<nodeId>/`):** Persistent `state.json`, deep-merged `contract.json`, schema-validated `handoffs/*.json`, append-only `feedback-bus.jsonl`, `checkDisjointOwnership()`, and token-bounded `packs/*.json` (`<= 12 KB`).
2. **Programmatic Recursive Orchestrator (`scripts/workflows/bloodgame_recursive.py`):** `run_workflow` script executing `NEEDS_SPLIT` recursively into disjoint `parallel(...)` waves, zero-token subprocess gates, `with_budget` per layer, fresh **Domain Synthesizer** after child waves, and Stage 4/5/7 modes.
3. **Gate & Test Integration:** Added `web/tests/test-context-bus.mjs` (`npm --prefix web run verify:context`), wired into Step 1/14 of `verify.ps1`, ignored `.bloodgame/` in `.gitignore` and `generate-codebase-map.mjs`.
4. **Updated SSOT Docs & Skills:** `docs/RECURSIVE_AGENTS.md`, `docs/META_LOOP.md`, `.agents/skills/bloodgame-feature-loop/SKILL.md`, and `AGENTS.md` upgraded to Loop v6.1.

---

## Round 1 — F07-organic-foliage-and-terrain-props (Organic Foliage, Cover & Asset Compression)
**Date:** 2026-12-31
**Final 5-Critic Panel (R27, `0` critical defects, all 30 dims `>= 8`):**
- Critic 1 (`visual-realism`): **PASS `8.17`** (`8, 8, 8, 8, 8, 9`)
- Critic 2 (`animation-vfx-feel`): **PASS `8.00`** (`8, 8, 8, 8, 8, 8`)
- Critic 3 (`gameplay-p2p-perf`): **PASS `8.30`** (`9, 8, 8, 9, 8, 8`)
- Critic 4 (`living-world-completeness`): **PASS `8.33`** (`8, 8, 9, 8, 8, 9`)
- Critic 5 (`architecture-reuse`): **PASS `8.50`** (`8, 8, 8, 9, 9, 9`)
- **Overall Mean:** **`8.26 / 10.0`**

### Findings (Root Causes Across R1–R27)
1. **Uncompressed GLB payloads & LOD1 texture bloat:** `limestone_boulder.py` packed three 1024px lossless PNGs (`4.87 MB`), and `export_foliage_lod1` exported full 512px packed textures inside `*_lod1.glb` (`552–692 KB`) even though runtime `extractLod1PoolsSharingMaterials` discards LOD1 textures.
2. **LOD1 split draw-call trap on elevated cameras:** Lowering LOD1 thresholds on 3 multi-material slices simultaneously (`boulevard`, `skyline`, `traffic`) caused `p2p-05 overview` to straddle all three cutoffs and jump from `188 -> 206` draws (`> 195`). Switching only `skyline` (`useBgLod1 = true` on both tiers + hotel LOD1 `75m/110m`) reclaimed **~40k tris** on `highTwoCar` (`99.1% -> 94.7%`) and **~22.3k tris** on `p2p overview` (`99.3% -> 95.9%`) at `192/195` draws.
3. **Shader/material traps caught by visual critics:** `DoubleSide` flipped dome normals to `-Y` at night (jet-black fronds, fixed via `vFolDomeViewN` backface restoration); raw `roughness * roughnessMap.g` glossy leaves reflected white HDR sun patches (fixed via matte-satin `roughnessFactor >= 0.76` + `directSpecular *= 0.35` + clean `u < 0.77` leaf/bark split); green leaf sprite muddied coral-red hibiscus petals (fixed via neutral grayscale sprite).
4. **Missing automated anti-slop AST guard:** Nothing mechanically prevented future slices from re-introducing `DodecahedronGeometry`/`IcosahedronGeometry` rocks or Canvas-2D cross-card bush builders inside `web/src/slices/`.

### Concrete Flow & Gate Upgrades Applied
1. **Added `checkNoProceduralFoliageOrRockSlop()` AST gate** in `web/tests/lib/arch-checks.mjs`, wired into `web/tests/verify-architecture.mjs` (`noProceduralSlop`), with 3 unit tests in `web/tests/test-verify-architecture.mjs` (`no-procedural-slop-pass`, `no-procedural-slop-fail-dodecahedron`, `no-procedural-slop-fail-bush-card`).
2. **Asset compression pattern proven:** JPEG `diff`/`nor_gl` + 512px `ARM` (`limestone_boulder.glb` **4.87 MB → 1.03 MB**, **-4.00 MB VRAM**) and 64×64 LOD1 image stubs (`coastal_*_lod1.glb` **552–692 KB → 29–50 KB**, **-93% disk**).
3. **Two-way cover & spatial audio hardening:** `ray_boulder_max_range` clamps upstream slice raycasts in `actors.blood`; `validate_foliage_snapshot` rejects unused encoding gaps; `p2p-phase1h.mjs` asserts finite bounded `clientSpatial` (`lastPan`, `lastDistGain`).

### Carry-Forward Polish Notes for Next Slices (Non-Blocking Minors)
- Extract `attachInstanceOpacityPatch()` into `web/src/engine/shader-utils.ts` to remove duplication across `foliage.ts`, `boulevard/dressing.ts`, and `fuel/fuel.ts`.
- Split `foliage.ts` (`440/450` SLOC) and consolidate `shrub_04` atlas calibration + `stub_scene_images(64)` into `foliage_common.py` before next foliage extension.
- Track per-event-type `(x, z)` coordinates (or a tiny event ring) for simultaneous foliage+rock spatial audio in `E04`.
- Add `10–15` overview draw-call headroom on `medium` before landing heavy `F08` architecture variants.

### Next Round Entry Point
- `F08-modular-architectural-variety` (`unexpanded`, priority 2): Stage 0 recursive DAG expansion into `>= 3` distinct enterable coastal building archetypes.

---

## Round 2 — F08a-coastal-commercial-storefront ("PALM SURF & ESPRESSO")
**Date:** 2027-01-01
**Final 5-Critic Panel (R3, `0` critical defects, all dims `>= 7`):**
- Critic 1 (`visual-realism`): **PASS `8.00`** (min `8`) *[R1 `6.50` -> R2 `8.00` -> R3 `8.00`]*
- Critic 2 (`animation-vfx-feel`): **PASS `8.00`** (min `7`) *[R1 `5.83` -> R2 `7.50` -> R3 `8.00`]*
- Critic 3 (`gameplay-p2p-perf`): **PASS `8.20`** (min `8`) *[R1 `7.33` -> R2 `8.33` -> R3 `8.20`]*
- Critic 4 (`living-world-completeness`): **PASS `8.00`** (min `8`) *[R1 `6.50` -> R2 `7.33` -> R3 `8.00`]*
- Critic 5 (`architecture-reuse`): **PASS `8.17`** (min `8`) *[R1 `7.33` -> R2 `8.33` -> R3 `8.17`]*
- **Overall Mean:** **`8.07 / 10.0`** *(R1 `6.70` -> R2 `7.90` -> R3 `8.07`)*

### Findings (Root Causes Across R1–R3)
1. **Box-architecture decimation spikes (`coastal_shop_lod1.glb`):** `decimate_object(0.50)` produced jagged triangular spikes on flat roof parapets and awnings. Replacing decimation with an exterior-only 4-mesh shell + `16×16` stub textures yielded a razor-clean `294,740 B` mesh.
2. **Blender export & material traps:** Raw `foreach_set` JPEG saves corrupted atlas handling (solved via `pack_jpeg_image` in `arm_materials.py`), and `vertexColors: false` silently discarded baked `COLOR_0` AO.
3. **Ray proximity & mutation ordering:** Patio agaves/bistros (`x > -30.0`) were tested after facade marquees behind them (`x = -30.13`), and `skyline.blood:167-168` mutates shop/marquee state before verifying whether a billboard `best_t` was closer.
4. **Remote P2P event & LOD1 pool straddling:** A single `'shop_door'` control event caused remote clients to always play `playShopDoor(true)` (missing close latch thud); elevated `p2p-05 overview` initially spiked to `203/195` draws across `full + lod1` double pools until `shopLodDistSq`/`doorCullDistSq = 36m` and vista `lod1` pinning reduced it to `189–191/195`.
5. **Tight shared root headroom:** `sim/game/world/actors.blood` reached `442/450` SLOC (`dispatch_prompt_action` `26/30` CC), `lookdev night` hit `193/195` draws, and `verify-assets.mjs` only audited LOD0 (missing sibling `*_lod1.glb` schema, size, triangle, and `.001` suffix checks).

### Concrete Flow & Gate Upgrades Applied
1. **Added `auditLod1Buffer()` sibling LOD1 validator** in `web/tests/verify-assets.mjs` (enforces `lod1MaxBytes`, Khronos `gltf-validator` `0` errors, `0 < lod1Triangles <= lod0Triangles`, clean material names without `.001` suffixes, and opt-in `requireCleanLod1MeshNames: true`), plus **3 unit tests** in `web/tests/test-verify-assets.mjs` (`lod1-clean-pass`, `lod1-exceeds-max-bytes-fail`, `lod1-suffix-leak-fail`).
2. **Opted `coastal_shop.glb` into strict LOD1 budgets** (`"lod1MaxBytes": 327680`, `"requireCleanLod1MeshNames": true`) in `assets/asset-budgets.json`.
3. **Upgraded `.agents/skills/bloodgame-art-asset/SKILL.md`** with Loop v6.1 architectural LOD1 guardrails (no `decimate_object()` on box architecture, reuse `SDF_GLYPHS`/`text_dist()`/`strip_glb_lod1_suffixes()`, `pack_jpeg_image()`, preserve `COLOR_0`, align `lodDistSq`/`doorCullDistSq`).
4. **Synced spec doc parity** in `docs/features/08a-coastal-commercial-storefront.md` (`coastal_shop_interior.py`, `[x] 1:1` collider checks, `<= 320 KB` LOD1 budget).

### Carry-Forward Items Scheduled for Pre-F08b / F08b
1. Split `sim/game/world/actors.blood` (`442/450` SLOC, `dispatch_prompt_action` `26/30` CC) before adding `F08b` Blood logic.
2. Fix `skyline.blood` `apply_skyline_weapon_hit` so billboard `best_t` is compared before mutating shop/marquee state.
3. Split `'shop_door'` into `'shop_door_open'` / `'shop_door_close'` in `web/src/app/world-events.ts` & `web/src/slices/skyline/audio.ts`.
4. Reclaim `night` (`193/195`) and `p2p-05 overview` (`191/195`) draw headroom during `F08b` LOD1 pooling (plus check distant night skyline diagonal window cutouts).
5. Track vista marquee shatter bits in `capture_skyline_intact_mask` for remote client sparks.

### Next Round Entry Point
- `F08b-art-deco-residential-apartments` (`ready`, priority 2): 4-Story Streamline Moderne Coastal Apartments (Balconies & Water Tower).
