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
