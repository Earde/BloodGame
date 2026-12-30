---
name: bloodgame-feature-loop
description: End-to-end 5-stage Top-1% feature delivery and polish loop for BloodGame (Loop v3.1: Spec + Reuse-First Audit + Living World Matrix, Parallel Asset Slices + Hard Stage 1.5 Turntable Critic, Split Specialist Build with disjoint slice ownership & thin composition roots + 4-Layer LookDev, 14-Step Technical Gate incl. Architecture/ABI/Map Gate, Fresh-Context Quad Critics, Max-3-Round Anti-Regression Polish Loop). Use whenever building, upgrading, or polishing any gameplay, rendering, asset, HUD, audio, or multiplayer feature in BloodGame.
---

# BloodGame — Loop v3.1: Agent-First Multi-Subagent Quad-Critic Feature Loop

Follow these stages in exact order. **Never skip Stage 1, Stage 1.5 (incl. Turntable Critic), or Stage 4. Never self-grade.**

## Stage 1 — Feature Spec, Reuse-First Audit & Living World Matrix (`docs/features/<slug>.md`)
1. Read `docs/ARCHITECTURE.md` and `docs/CODEBASE_MAP.json` **first** (Reuse-First Audit — see `.agents/skills/bloodgame-architecture/SKILL.md`).
2. Read `docs/references/*.jpg` (all 3 approved Top-1% benchmarks), `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, and `docs/features/_TEMPLATE.md`.
3. Create `docs/features/<NN>-<slug>.md` filling out **every** section:
   - Reuse-First Audit (exact `sim/core/`, `web/src/engine/`, `assets/scripts/lib/` symbols reused, new slice dirs, disjoint ownership, 1-line composition-root registrations)
   - Living World Depth & Interactivity Matrix (lifecycle states, `WorldClock` reactivity, interactions, recovery, zero fake buildings, unique identity)
   - Deep Sub-Slice Decomposition (if multi-system, each sub-slice runs the full loop + all 4 Critics)
   - Two-Tier ABI contract (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`, `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`), hybrid P2P sync, assets, juice/HUD/Web Audio hooks, presets, budgets, and verification pack (Blood tests + turntables + 6-frame state-transition filmstrip).
4. Set status to `In Build`.

## Stage 1.5 — Parallel Asset Slice Specialists & Hard Turntable Critic (BEFORE Coding!)
1. Read `.agents/skills/bloodgame-art-asset/SKILL.md` and `docs/ART_BIBLE.md` §5.1.
2. Declare CC0/CC-BY models, HDRIs, and PBR textures in `assets/manifest.json` and fetch via `node assets/scripts/fetch_cc0_assets.mjs`.
3. Delegate modular Blender 5.3 slice builders **in parallel** to disjoint specialists (`TypeName: "self"`):
   - Each specialist owns its own `assets/scripts/slices/<name>/` directory, reuses `assets/scripts/lib/{blender_utils,pbr_materials}.py`, iterates fast per-asset (`--only <file.glb>` -> `verify-assets.mjs --asset <file.glb>` -> `verify-turntable.mjs --asset <file.glb>`), and inspects its turntable PNG via `read_file`.
   - Integrator registers 1-line entries in `assets/scripts/build_all_assets.py` `BUILDERS` dict once.
4. Run full `node web/tests/verify-assets.mjs`, `npm --prefix web run build`, and `node web/tests/verify-turntable.mjs`.
5. **Hard Stage 1.5 Fresh-Context Turntable Critic (`TypeName: "research"`):** Grade every `web/test-artifacts/turntables/*.png` side-by-side against `docs/references/` and `docs/ART_BIBLE.md`. **Every asset must score `>= 8.0 / 10` with zero critical defects** before Stage 2.

## Stage 2 — Split Specialist Build (Disjoint Slices + 4-Layer Fast LookDev)
Read `.agents/skills/bloodgame-lookdev/SKILL.md` and `docs/SHADER_COOKBOOK.md`. **Wave B specialists NEVER edit composition roots (`sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`) concurrently!**

1. **Wave A — `Blood Sim & P2P Specialist`** (`sim/game/slices/<name>/*`, `sim/game/world/*`, `sim/game/ffi/wasm_exports.blood`, `web/src/engine/{wasm,net}.ts`, `web/src/slices/<name>/audio.ts`):
   - Reuse `sim.core` primitives; keep `sim.core` at `deps: []`, `caps: []`.
   - Update both sides of any Tier 2 ABI change (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`).
   - Keep hot tick + snapshot write/apply allocation-free (`@budget(max_heap_allocs: 0)`).
   - Write sibling `*_tests.blood` covering happy path, determinism, edge cases, NaN/duplicate snapshot rejection, and snapshot round-trip.
2. **Wave B — Parallel Visual Slice Specialists (disjoint files, fast ~8s `npm --prefix web run lookdev` loop)**:
   - **`Environment & Lighting Specialist`** (`web/src/slices/<name>/environment.ts` and assigned engine helpers): HDRI + PMREM IBL, tiered `CSM` + `N8AO` + `Bloom` + `LUT3D` + `SMAA`, safe `chainOnBeforeCompile`, world-space macro variation, clearcoat vs matte contrast, HUD (`web/src/app/hud.ts`).
   - **`VFX & Shader Specialist`** (`web/src/slices/<name>/vfx.ts` and `web/src/engine/vfx-atlas.ts`): procedural VFX atlas, soft smoke/spray/skid marks, NaN-safe GLSL, zero dead uniforms, clean `.dispose()`.
   - Both inspect `web/test-artifacts/lookdev/{aov-contact-sheet.png, 05-calibration.png, metrics.json}` side-by-side against `docs/references/*.jpg`.
3. **Integrator Wiring (single owner):**
   - Wire 1-line registrations in `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, and `assets/scripts/build_all_assets.py` (keep every root `<= 300` SLOC).
   - Regenerate structural map: `npm --prefix web run map`.
4. **Feature Playwright Scenario (`web/tests/scenarios/<NN>-<slug>.mjs`) & P2P (`web/tests/verify-p2p.mjs`):**
   - Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames), and `05-baseline-compare.png`.
   - Assert real relative deltas (`assertDeltaGreater`), audio telemetry, preset budgets, and `0` errors.

## Stage 3 — Technical Gate (14 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 14 steps** (Step 1/14 runs `verify-architecture.mjs` + `test-verify-architecture.mjs` before Blender; Step 5/14 runs `verify-resources.mjs`; Step 7/14 runs `blood lint` + `blood lint --dead --entry=sim.root sim`). **Never** weaken budgets, delete/skip tests, add `@ts-ignore`, or silence lints.

## Stage 4 — Independent Fresh-Context QUAD Critics (Zero Overlap)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md` §8 and invoke **four brand-new fresh-context subagents in parallel** (`TypeName: "research"`):
1. **`Visual Director Critic`** — reads ALL 3 `docs/references/*.jpg` first + LookDev AOV/calibration/metrics + ALL turntables + ALL gameplay PNGs.
2. **`Gameplay, P2P & Performance Critic`** — determinism, P2P convergence & audio parity, FPS/VRAM/draw presets, CSM/N8AO/LUT3D & `chainOnBeforeCompile` safety, Web Audio hooks, test rigor.
3. **`Living World & Interactivity Critic`** — `docs/LIVING_WORLD.md`, lifecycle states, `WorldClock` reactivity, unique identity, zero fake buildings, filmstrip proof.
4. **`Architecture & Reuse Critic`** (fast, text-only — NO screenshots!) — `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, changed files.

**Pass Gate:** ALL 4 Critics return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Anti-Regression Polish Loop (Max 3 Rounds)
- **If ALL 4 Critics PASS:** Update spec status to `Approved`, present all 4 Critic scores + artifact links, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If ANY Critic FAILS (Round 1..3):** Route each defect to its owning Specialist. Every Polish specialist runs `npm --prefix web run map` (if structure/exports changed), `node web/tests/verify-architecture.mjs`, `node web/tests/verify-resources.mjs`, `npm --prefix web run typecheck`, and `npm --prefix web run lookdev` (plus `--asset` turntable when touching `.glb`s) before handing back. Re-run `pwsh -File verify.ps1`, then spawn **4 brand-new fresh-context** Critics.
- **After 3 failed rounds:** Stop looping, keep `verify.ps1` green, and escalate with all rounds' Critic JSON verdicts and artifact links.
