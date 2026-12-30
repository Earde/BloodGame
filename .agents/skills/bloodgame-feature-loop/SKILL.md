---
name: bloodgame-feature-loop
description: End-to-end 5-stage Top-1% feature delivery and polish loop for BloodGame (Loop v3.0: Spec + Living World Matrix, Parallel Asset Specialists + Hard Stage 1.5 Fresh-Context Turntable Critic, Split Specialist Build with 4-Layer LookDev + AOV/Calibration Spheres, 13-Step Technical Gate incl. Dead-Resource & Shader Gate, Fresh-Context Reference-Anchored Triple Critics, Max-3-Round Anti-Regression Polish Loop). Use whenever building, upgrading, or polishing any gameplay, rendering, asset, HUD, audio, or multiplayer feature in BloodGame.
---

# BloodGame — Loop v3.0: Multi-Subagent Visual-First Triple-Critic Feature Loop

Follow these stages in exact order. **Never skip Stage 1, Stage 1.5 (incl. Turntable Critic), or Stage 4. Never self-grade.**

## Stage 1 — Feature Spec & Living World Matrix (`docs/features/<slug>.md`)
1. Read `docs/references/*.jpg` (all 3 approved Top-1% visual benchmarks), `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, and `docs/features/_TEMPLATE.md`.
2. Create `docs/features/<NN>-<slug>.md` filling out **every** section:
   - Player fantasy & goal
   - **Living World Depth & Interactivity Matrix** (lifecycle states, `WorldClock` reactivity, shoot/ram/break-in/interact paths, recovery cooldown, unique identity, zero fake buildings)
   - **Deep Sub-Slice Decomposition** if multi-system (each sub-slice runs the full loop + all 3 Critics!)
   - Blood sim & Wire ABI contract (`sim/`)
   - Hybrid P2P sync contract (binary `state` snapshot + reliable `control` world events)
   - Reproducible CC0/CC-BY assets / PBR textures / HDRI (`assets/manifest.json` + `ART_BIBLE.md`)
   - Game feel, camera dynamics, VFX, HUD & **Web Audio SFX hooks**
   - `low` / `medium` / `high` preset behavior & culling
   - Per-asset sanity & active performance budget impact (no obsolete 15 MB total cap)
   - Verification pack (Blood invariants + turntable assets + Playwright scenario angles + exact **6-frame state-transition filmstrip**)
3. Set status to `In Build`.

## Stage 1.5 — Parallel Asset Specialists & Hard Turntable Critic (BEFORE Coding!)
1. Read `.agents/skills/bloodgame-art-asset/SKILL.md` and `docs/ART_BIBLE.md` §5.1.
2. Shortlist **top-quality** artist-made CC0/CC-BY models (real PBR bark/foliage/trim, detailed vehicles with sculpted lights/brakes/diffusers), vivid pure-sky HDRIs (`qwantani_sunset_puresky_1k.hdr`, `rogland_clear_night_1k.hdr`), and crisp PBR texture sets in `assets/manifest.json`. Fetch via `node assets/scripts/fetch_cc0_assets.mjs`.
3. Delegate modular Blender 5.3 builders **in parallel** to disjoint specialists (`TypeName: "self"`):
   - **`Vehicle Asset Specialist`** -> `assets/scripts/build_vehicle.py`
   - **`Foliage, Coast & Props Asset Specialist`** -> `assets/scripts/build_foliage_coast.py`, `assets/scripts/build_street_props.py`
   - Each specialist enforces Blender QA rules (dielectric albedo sRGB `50–200`, normal blue mean `> 200`, zero z-fighting/flipped normals/negative scales, spherical foliage normals, enterable real-interior architecture), iterates fast per-asset (`--only <file.glb>` -> `verify-assets.mjs --asset <file.glb>` -> `verify-turntable.mjs --asset <file.glb>`), and inspects its own turntable PNG via `read_file`.
4. Run full `node web/tests/verify-assets.mjs`, `npm --prefix web run build`, and `node web/tests/verify-turntable.mjs`.
5. **Hard Stage 1.5 Fresh-Context Turntable Critic (`TypeName: "research"`):** Grade **every** `web/test-artifacts/turntables/*.png` side-by-side against `docs/references/` and `docs/ART_BIBLE.md`. **Every asset must score `>= 8.0 / 10` with zero critical silhouette/normal/material defects.** Route any failing asset back to its owning Asset Specialist (max 2 iterations) *before* entering Stage 2.

## Stage 2 — Split Specialist Build (Blood-First + 4-Layer Fast LookDev)
Read `.agents/skills/bloodgame-lookdev/SKILL.md` and `docs/SHADER_COOKBOOK.md`. Split work across focused specialists so no single agent tries to juggle sim, lighting, materials, and VFX in one mega-turn:

1. **Wave A — `Blood Sim & P2P Engineer` (`sim/sim.blood`, `sim/sim_tests.blood`, `web/src/wasm.ts`, `web/src/net.ts`, `web/src/audio.ts`)**:
   - Implement simulation rules, edge cases, camera dynamics, snapshot serialization (shared `SNAPSHOT_FLOATS` incl. `sim_root`), distinct `WorldEvent` & SFX seq counters (never infer events from `sparkSeq`), and deterministic FX emission in Blood.
   - Zero static polish props — every roadside/playable prop is interactive/destructible + repairable with eased state transitions.
   - Keep hot tick + snapshot write/apply allocation-free (`@budget(max_heap_allocs: 0)`).
   - Write unit tests covering happy path, determinism, edge cases, NaN/duplicate snapshot rejection, and snapshot round-trip.
2. **Wave B — Parallel Visual Specialists (disjoint files, fast ~8s `npm --prefix web run lookdev` loop following Layers A → D!)**:
   - **`Lighting, Sky & Environment Material Specialist`** (`web/src/renderer-core.ts`, `web/src/environment.ts`, `web/index.html`):
     - HDRI sky background + PMREM IBL (`qwantani_sunset_puresky_1k.hdr` / `rogland_clear_night_1k.hdr`), tiered `CSM` (0 / 2×1024 / 3×2048) + `N8AOPostPass` (`halfRes: true`, `gammaCorrection: false`) + `EffectPass` (`Bloom`, `Vignette`, `ToneMapping`, `LUT3D`, `SMAA`), safe `chainOnBeforeCompile`, world-space road/concrete macro-variation & weathering, shoreline foam + Fresnel ocean, clearcoat car paint vs matte asphalt/tiles, per-car emissive headlights & brake lights (`<= 5.0`), compact unobstructed HUD.
   - **`VFX & Shader Specialist`** (`web/src/vfx-atlas.ts`, `web/src/vfx.ts`):
     - Startup-baked procedural VFX atlas (4-channel periodic noise + soft smoke puff + 4-point star glint), 2-phase curl-flow advection, noise-eroded soft drift smoke & streaked water spray, optional depth-softened particles, dark reflective wet-concrete puddles, true per-instance `aOpacity` alpha-fading skid marks, dual sidewalk+road streetlamp pools, distinct wood splinters vs metal sparks, NaN-safe GLSL, zero dead uniforms, clean `.dispose()`.
   - Both specialists iterate via `npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev`, inspecting **`web/test-artifacts/lookdev/aov-contact-sheet.png`** (`reference | beauty | clay | value | roughness`), **`05-calibration.png`**, and **`metrics.json`** via `read_file` side-by-side against `docs/references/*.jpg`.
3. **Projector Wiring (`web/src/main.ts`)**:
   - Pure dumb projector reading flat WASM buffers into pre-allocated `THREE.InstancedMesh` pools using shared `POOL_CAP` constants. Zero gameplay or physics logic in TypeScript.
4. **Feature Playwright Scenario (`web/tests/scenarios/<NN>-<slug>.mjs`) & P2P (`web/tests/verify-p2p.mjs`)**:
   - Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames across motion/transitions/VFX), and `05-baseline-compare.png`.
   - Assert real relative delta VFX/gameplay/audio/multi-car preset budget checks (`assertDeltaGreater`) and `0` console/page/request errors.

## Stage 3 — Technical Gate (13 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 13 steps** (including `web/tests/verify-resources.mjs` — the Dead-Resource & Shader Gate checking for orphaned assets and dead shader uniforms). **Never** weaken budgets, delete/skip tests, raise thresholds, add `@ts-ignore`, or silence lints to turn it green.

## Stage 4 — Independent Fresh-Context TRIPLE Critics (Anti-Grade-Inflation)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md`:

1. Invoke **three brand-new fresh-context subagents in parallel** via `invoke_subagent` (`TypeName: "research"`):
   - **`Visual Director Critic`**: MUST inspect ALL 3 `docs/references/*.jpg` **first**, then `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, **`web/test-artifacts/lookdev/aov-contact-sheet.png`** (`reference | beauty | clay | value | roughness`), **`web/test-artifacts/lookdev/05-calibration.png`**, **`web/test-artifacts/lookdev/metrics.json`**, ALL `web/test-artifacts/turntables/*.png`, and ALL solo, P2P, and scenario PNGs.
   - **`Gameplay Architecture Critic`**: Pass `AGENTS.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/SHADER_COOKBOOK.md`, `docs/CRITIC_RUBRIC.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, `docs/features/<slug>.md`, changed file paths, and all telemetry JSON reports (incl. `turntable-summary.json` and `verify-resources.mjs` clean result).
   - **`Living World Critic`**: Pass `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, `sim/sim.blood`, `sim/sim_tests.blood`, scenario script & `report.json`, and visual state-transition PNGs (`01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`).
2. **Do NOT bias the Critics:** Never include self-praise, excuses, or "looks good for a browser game" framing.
3. **Pass Gate:** **ALL 3 Critics** must return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Anti-Regression Polish Loop (Max 3 Rounds)
- **If ALL 3 Critics PASS:** Update spec status to `Approved`, present all 3 Critic scores + artifact links, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If ANY Critic FAILS (Round 1..3):** Route each `criticalDefects` and `critical`/`major` `requiredFixes` item back to its matching Specialist (Asset / Sim / Lighting / VFX).
  - **Anti-Regression Polish Rule:** Every Polish specialist **must** run `node web/tests/verify-resources.mjs` + `npm --prefix web run typecheck` + `npm --prefix web run lookdev` (and `--asset` + `verify-turntable.mjs --asset` when touching `.glb`s) and visually inspect the resulting AOV/turntable PNGs **before** handing back.
  - Re-run `pwsh -File verify.ps1` until all 13 steps exit `0`, then spawn **3 brand-new fresh-context** Critic subagents.
- **If still failing after 3 rounds:** Stop looping, keep `verify.ps1` green (or note exact blocker), and escalate to the user with every round's Critic verdicts and direct links to the latest screenshots/turntables.
