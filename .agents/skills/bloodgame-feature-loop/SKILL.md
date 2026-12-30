---
name: bloodgame-feature-loop
description: End-to-end 5-stage Top-1% feature delivery and polish loop for BloodGame (Loop v2.2: Spec + Living World Matrix, Stage 1.5 Turntable-First Asset & Look-Dev Gate, Build with zero-slop VFX & strict guards, 12-Step Technical Gate, Fresh-Context Reference-Anchored Triple Critics, Max-3-Round Polish Loop). Use whenever building, upgrading, or polishing any gameplay, rendering, asset, HUD, audio, or multiplayer feature in BloodGame.
---

# BloodGame — Loop v2.2: Deep-Craft Visual-First Triple-Critic Feature Loop

Follow these stages in exact order. **Never skip Stage 1, Stage 1.5, or Stage 4. Never self-grade.**

## Stage 1 — Feature Spec & Living World Matrix (`docs/features/<slug>.md`)
1. Read `docs/references/*.jpg` (all 3 approved Top-1% visual benchmarks), `docs/ART_BIBLE.md`, `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, and `docs/features/_TEMPLATE.md`.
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

## Stage 1.5 — Visual Asset & Look-Dev Turntable Gate (BEFORE Coding!)
1. Read `.agents/skills/bloodgame-art-asset/SKILL.md` and `docs/ART_BIBLE.md` §5.1.
2. Shortlist **top-quality** artist-made CC0/CC-BY models (real PBR bark/foliage/trim, detailed vehicles with sculpted lights/brakes/diffusers), HDRIs (cloudy pure-sky for sunset), and crisp PBR texture sets in `assets/manifest.json`.
3. Fetch (`node assets/scripts/fetch_cc0_assets.mjs`), normalize in headless Blender 5.3, register every `.glb` in `assets/asset-budgets.json`, and run `verify-assets.mjs` + `verify-turntable.mjs`.
4. **Visually inspect ALL `web/test-artifacts/turntables/*.png` via `read_file` BEFORE writing any `sim/` or `web/src/` code.** Reject/replace weak silhouettes, cartoon trunks, missing brakes/lights, or bad grounding immediately.

## Stage 2 — Build (Vertical, Complete, Blood-First)
Execute in clean dependency order:
1. **Blood Brain (`sim/sim.blood` & `sim/sim_tests.blood`)**:
   - Implement simulation rules, edge cases, camera dynamics, snapshot serialization (shared `SNAPSHOT_FLOATS` incl. `sim_root`), and deterministic audio/FX event hooks in Blood.
   - Zero static polish props — every roadside/playable prop is interactive/destructible + repairable.
   - Keep hot tick + snapshot write/apply allocation-free (`@budget(max_heap_allocs: 0)`).
   - Write unit tests covering happy path, determinism, edge cases, and snapshot round-trip.
2. **Dumb Projector (`web/src/`)**:
   - Read flat WASM buffers via cached views and project into pre-allocated `THREE.InstancedMesh` pools using shared `POOL_CAP` constants (never silently drop instances!).
   - Follow `docs/ART_BIBLE.md` §5.1: cloudy HDRI `scene.background` + PMREM IBL, texel-snapped tight shadows + contact AO on all presets, `luminanceThreshold >= 1.50` bloom, pinpoint `THREE.Points` night stars, organic VFX textures (no opaque water balls, no square puddles, no curb-clipping headlight planes).
   - Single Client SFX path (`skipDiscreteEvents = true` on `audio.updateFromTelemetry`), distinct typed `control` events, dispose raw HDRIs after PMREM bake & GLB textures on unload, zero per-frame allocations in `renderFrame()`.
   - **Zero gameplay or physics logic in TypeScript.**
3. **Feature Playwright Scenario (`web/tests/scenarios/<NN>-<slug>.mjs`)**:
   - Import shared helpers (`loadPerfBudgets`, `createFilmstrip`, `createBaselineCompare`, `assert`, `assertDeltaGreater`) from `../lib/harness.mjs`.
   - Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames across motion/transitions/VFX), and `05-baseline-compare.png` (if a baseline exists).
   - Assert real relative delta VFX/gameplay/audio/budget checks (`assertDeltaGreater`) and `0` console/page/request errors.

## Stage 3 — Technical Gate (12 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 12 steps** (CC0 manifest fetch, Blender build, glTF asset gate, `blood check`/`lint`/`test`/`build wasm32`, `tsc`/`vite build`, HDRI Studio Turntable, solo visual, 2-tab P2P WebRTC, feature scenarios + filmstrip).
**Never** weaken budgets, delete/skip tests, raise thresholds, add `@ts-ignore`, or silence lints to turn it green.

## Stage 4 — Independent Fresh-Context TRIPLE Critics (Anti-Grade-Inflation)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md`:

1. Invoke **three brand-new fresh-context subagents in parallel** via `invoke_subagent` (`TypeName: "research"`):
   - **`Visual Director Critic`**: MUST inspect ALL 3 `docs/references/*.jpg` **first**, then `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, ALL `web/test-artifacts/turntables/*.png`, and ALL solo, P2P, and scenario PNGs. Graded strictly under the **Anti-Grade-Inflation Calibration Scale** (blocky/programmer art = `1–3/10`, basic WebGL = `4–5/10`, matches refs at 60 FPS = `8+/10`).
   - **`Gameplay Architecture Critic`**: Pass `AGENTS.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/CRITIC_RUBRIC.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, `docs/features/<slug>.md`, changed file paths, and all telemetry JSON reports (incl. `turntable-summary.json`).
   - **`Living World Critic`**: Pass `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, `sim/sim.blood`, `sim/sim_tests.blood`, scenario script & `report.json`, and visual state-transition PNGs (`01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`).
2. **Do NOT bias the Critics:** Never include self-praise, excuses, or "looks good for a browser game" framing.
3. **Pass Gate:** **ALL 3 Critics** must return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Polish Loop (Max 3 Rounds)
- **If ALL 3 Critics PASS:**
  - Update spec status to `Approved`.
  - Present a concise summary with all 3 Critic scores, links to key screenshots/turntables, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If ANY Critic FAILS (Round 1..3):**
  1. Fix **every** `criticalDefects` item and **every** `critical`/`major` item in `requiredFixes` (plus quick `minor` wins).
  2. Re-run `pwsh -File verify.ps1` until exit `0`.
  3. Spawn **3 brand-new fresh-context** Critic subagents (never reuse prior Critic conversations).
- **If still failing after 3 rounds:**
  - Stop looping. Keep `verify.ps1` green (or note exact blocker) and escalate to the user with every round's Critic JSON verdicts, unresolved gaps vs `docs/references/`, and direct links to the latest screenshots/turntables.
