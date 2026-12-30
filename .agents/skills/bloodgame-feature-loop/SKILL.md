---
name: bloodgame-feature-loop
description: End-to-end 5-stage Top-1% feature delivery and polish loop for BloodGame (Spec, Build with CC0/HDRI Turntable Gate, 12-Step Technical Gate, Fresh-Context Reference-Anchored Dual Critics, Max-3-Round Polish Loop). Use whenever building, upgrading, or polishing any gameplay, rendering, asset, HUD, audio, or multiplayer feature in BloodGame.
---

# BloodGame — Loop v2: 5-Stage Top-1% Feature Delivery Loop

Follow these 5 stages in exact order. **Never skip Stage 1 or Stage 4. Never self-grade.**

## Stage 1 — Feature Spec (`docs/features/<slug>.md`)
1. Read `docs/references/*.jpg` (all 3 approved Top-1% visual benchmarks), `docs/ART_BIBLE.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, and `docs/features/_TEMPLATE.md`.
2. Create `docs/features/<NN>-<slug>.md` filling out **every** section:
   - Player fantasy & goal
   - Blood sim & Wire ABI contract (`sim/`)
   - P2P snapshot sync contract
   - Reproducible CC0 assets / PBR textures / HDRI (`assets/manifest.json` + `ART_BIBLE.md`)
   - Game feel, camera dynamics, VFX, HUD & **Web Audio SFX hooks**
   - `low` / `medium` / `high` preset behavior
   - Performance budget impact
   - Verification pack (Blood invariants + turntable assets + Playwright scenario angles + exact 6-frame filmstrip)
3. Set status to `In Build`.

## Stage 2 — Build (Vertical, Complete, Blood-First)
Execute in clean dependency order:
1. **Assets, PBR & HDRI** (read `.agents/skills/bloodgame-art-asset/SKILL.md`):
   - **Never** blind-`bmesh` sculpt hero vehicles, characters, or organic foliage.
   - Register CC0 HDRIs, PBR sets, and artist-made 3D models in `assets/manifest.json` and run `node assets/scripts/fetch_cc0_assets.mjs`.
   - Normalize/upgrade via headless Blender 5.3, register every `.glb` in `assets/asset-budgets.json`, and verify on the standalone **HDRI Studio Turntable** (`web/test-artifacts/turntables/<asset>.png`).
2. **Blood Brain (`sim/sim.blood` & `sim/sim_tests.blood`)**:
   - Implement simulation rules, edge cases, camera dynamics, snapshot serialization, and deterministic audio/FX event hooks in Blood.
   - Keep hot tick + snapshot write/apply allocation-free (`@budget(max_heap_allocs: 0)`).
   - Write unit tests covering happy path, determinism, edge cases, and snapshot round-trip.
3. **Dumb Projector (`web/src/`)**:
   - Read flat WASM buffers and project into pre-allocated `THREE.InstancedMesh` pools + HDRI/PMREM lighting + selective bloom + Web Audio SFX playback + clean Vice Coast HUD.
   - **Zero gameplay or physics logic in TypeScript.**
   - Respect `low` / `medium` / `high` presets (`docs/PERFORMANCE_BUDGETS.md`) and `.dispose()` resources cleanly.
4. **Feature Playwright Scenario (`web/tests/scenarios/<NN>-<slug>.mjs`)**:
   - Import shared helpers (`loadPerfBudgets`, `createFilmstrip`, `createBaselineCompare`, `assert`) from `../lib/harness.mjs`.
   - Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames across motion/transitions/VFX), and `05-baseline-compare.png` (if a baseline exists).
   - Assert real gameplay/audio/budget deltas and `0` console/page/request errors.

## Stage 3 — Technical Gate (12 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 12 steps** (CC0 manifest fetch, Blender build, glTF asset gate, `blood check`/`lint`/`test`/`build wasm32`, `tsc`/`vite build`, HDRI Studio Turntable, solo visual, 2-tab P2P WebRTC, feature scenarios + filmstrip).
**Never** weaken budgets, delete/skip tests, raise thresholds, add `@ts-ignore`, or silence lints to turn it green.

## Stage 4 — Independent Fresh-Context Dual Critics (Anti-Grade-Inflation)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md`:

1. Invoke **two brand-new fresh-context subagents in parallel** via `invoke_subagent` (`TypeName: "research"`):
   - **`Visual Director Critic`**: MUST inspect ALL 3 `docs/references/*.jpg` **first**, then `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, ALL `web/test-artifacts/turntables/*.png`, and ALL solo, P2P, and scenario PNGs. Graded strictly under the **Anti-Grade-Inflation Calibration Scale** (blocky/programmer art = `1–3/10`, basic WebGL = `4–5/10`, matches refs at 60 FPS = `8+/10`).
   - **`Gameplay Architecture Critic`**: Pass `AGENTS.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/CRITIC_RUBRIC.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, `docs/features/<slug>.md`, changed file paths, and all telemetry JSON reports (incl. `turntable-summary.json`).
2. **Do NOT bias the Critics:** Never include self-praise, excuses, or "looks good for a browser game" framing.
3. **Pass Gate:** Both Critics must return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Polish Loop (Max 3 Rounds)
- **If BOTH Critics PASS:**
  - Update spec status to `Approved`.
  - Present a concise summary with both Critic scores, links to key screenshots/turntables, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If EITHER Critic FAILS (Round 1..3):**
  1. Fix **every** `criticalDefects` item and **every** `critical`/`major` item in `requiredFixes` (plus quick `minor` wins).
  2. Re-run `pwsh -File verify.ps1` until exit `0`.
  3. Spawn **brand-new fresh-context** Critic subagents (never reuse prior Critic conversations).
- **If still failing after 3 rounds:**
  - Stop looping. Keep `verify.ps1` green (or note exact blocker) and escalate to the user with every round's Critic JSON verdicts, unresolved gaps vs `docs/references/`, and direct links to the latest screenshots/turntables.
