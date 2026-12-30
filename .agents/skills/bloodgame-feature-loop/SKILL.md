---
name: bloodgame-feature-loop
description: End-to-end 5-stage Top-1% feature delivery and polish loop for BloodGame (Loop v3.2: Recursive D0->D1->D2->D3 Agent Tree, Spec + Reuse-First Audit + Living World Matrix, Recursive Asset Domain Leads + Flat Stage 1.5 Turntable Critic, Split Specialist Build with disjoint slice ownership & locked composition roots + 4-Layer LookDev, 14-Step Technical Gate incl. Architecture/ABI/Map Gate, Flat Fresh-Context Quad Critics, Max-3-Round Anti-Regression Polish Loop). Use whenever building, upgrading, or polishing any gameplay, rendering, asset, HUD, audio, or multiplayer feature in BloodGame.
---

# BloodGame — Loop v3.2: Recursive Multi-Agent Quad-Critic Feature Loop

Follow these stages in exact order and follow the **`D0 -> D1 -> D2 -> D3` recursive delegation protocol** in `docs/RECURSIVE_AGENTS.md` (max depth `3`; **Never-Fill-Context Rule:** any node owning `>= 2` independent assets, `>= 2` independent slices/files, or `> ~200` SLOC across distinct concerns spawns parallel `TypeName: "self"` children with disjoint `OWNED_PATHS`/`FORBIDDEN_PATHS` and compact `<= 25`-line handoffs). **Never skip Stage 1, Stage 1.5 (incl. Turntable Critic), or Stage 4. Never self-grade.**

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
3. Delegate modular Blender 5.3 slice builders **recursively** (`D0 -> D1 Asset Domain Leads -> D2/D3 single-asset micro-specialists`, `TypeName: "self"`):
   - Each `D1` Asset Domain Lead (e.g., Architecture, Street Furniture, Coastal Nature) fans out to disjoint `D2`/`D3` leaf specialists owning **1 asset** inside `assets/scripts/slices/<name>/` and reusing `assets/scripts/lib/{blender_utils,pbr_materials}.py`.
   - Leaves run `--only <file.glb>` and `verify-assets.mjs --asset <file.glb>`; `D1` Leads run `verify-turntable.mjs --asset <list>`, inspect turntable PNGs via `read_file`, and may spawn a fast `research` **Domain Visual Pre-Critic** before bubbling up.
   - `D0` Integrator registers 1-line entries in `assets/scripts/build_all_assets.py` `BUILDERS` dict once after all child agents return.
4. Run full `node web/tests/verify-assets.mjs`, `npm --prefix web run build`, and `node web/tests/verify-turntable.mjs`.
5. **Hard Stage 1.5 Flat Fresh-Context Turntable Critic (`TypeName: "research"`, spawned directly by `D0`):** Grade every `web/test-artifacts/turntables/*.png` side-by-side against `docs/references/` and `docs/ART_BIBLE.md`. **Every asset must score `>= 8.0 / 10` with zero critical defects** before Stage 2.

## Stage 2 — Recursive Split Specialist Build (Disjoint Slices + 4-Layer Fast LookDev)
Read `.agents/skills/bloodgame-lookdev/SKILL.md`, `docs/SHADER_COOKBOOK.md`, and `docs/RECURSIVE_AGENTS.md`. **Composition roots (`sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`) are locked until all leaf agents return.** Every `D1` Domain Lead fans out to `D2`/`D3` micro-specialists (`<= 250` SLOC, 1–2 files each) whenever holding `>= 2` independent slices/files or `> ~200` SLOC across distinct concerns.

1. **Wave A — `D1 Blood Sim & P2P Lead`** (`sim/game/slices/<name>/*`, `sim/game/world/*`, `sim/game/ffi/wasm_exports.blood`, `web/src/engine/{wasm,net}.ts`, `web/src/slices/<name>/audio.ts`):
   - Fan out independent Blood slices and `*_tests.blood` / audio leaves to `D2`/`D3` specialists.
   - Reuse `sim.core` primitives; keep `sim.core` at `deps: []`, `caps: []`.
   - Update both sides of any Tier 2 ABI change (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`).
   - Keep hot tick + snapshot write/apply allocation-free (`@budget(max_heap_allocs: 0)`).
   - Write sibling `*_tests.blood` covering happy path, determinism, edge cases, NaN/duplicate snapshot rejection, and snapshot round-trip.
2. **Wave B — Parallel `D1` Visual Domain Leads (disjoint files, fast ~8s `npm --prefix web run lookdev` loop)**:
   - **`D1 Environment & Lighting Lead`** (`web/src/slices/<name>/environment.ts` and assigned engine helpers): HDRI + PMREM IBL, tiered `CSM` + `N8AO` + `Bloom` + `LUT3D` + `SMAA`, safe `chainOnBeforeCompile`, world-space macro variation, clearcoat vs matte contrast, HUD (`web/src/app/hud.ts`).
   - **`D1 Interactive Props / VFX / LookDev Lead`** (`web/src/slices/<name>/vfx.ts`, prop render slices, and `web/src/engine/vfx-atlas.ts`): procedural VFX atlas, soft smoke/spray/skid marks, NaN-safe GLSL, zero dead uniforms, clean `.dispose()`.
   - Leads run domain checks, inspect `web/test-artifacts/lookdev/{aov-contact-sheet.png, 05-calibration.png, metrics.json}` side-by-side against `docs/references/*.jpg`, and may spawn an optional fast `research` **Domain Visual Pre-Critic** before Stage 3.
3. **`D0` Integrator Wiring (single owner):**
   - Wire 1-line registrations in `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, and `assets/scripts/build_all_assets.py` (keep every root `<= 300` SLOC).
   - Regenerate structural map: `npm --prefix web run map`.
4. **`D1` Scenario & P2P Verification Lead (`web/tests/scenarios/<NN>-<slug>.mjs` & `web/tests/verify-p2p.mjs`):**
   - Produce `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames), and `05-baseline-compare.png`.
   - Assert real relative deltas (`assertDeltaGreater`), audio telemetry, preset budgets, and `0` errors.

## Stage 3 — Technical Gate (14 Steps)
Run the single fail-fast verification pipeline from the repo root:

```powershell
pwsh -File verify.ps1
```

Must exit `0` across **all 14 steps** (Step 1/14 runs `verify-architecture.mjs` + `test-verify-architecture.mjs` before Blender; Step 5/14 runs `verify-resources.mjs`; Step 7/14 runs `blood lint` + `blood lint --dead --entry=sim.root sim`). **Never** weaken budgets, delete/skip tests, add `@ts-ignore`, or silence lints.

## Stage 4 — Independent Flat Fresh-Context QUAD Critics (Zero Overlap)
Set spec status to `In Critic Review`. Follow `docs/CRITIC_RUBRIC.md` §8 and `docs/RECURSIVE_AGENTS.md` §6: `D0` invokes **four brand-new flat fresh-context subagents in parallel** (`TypeName: "research"`, zero build history, never nested under a `D1` Lead):
1. **`Visual Director Critic`** — reads ALL 3 `docs/references/*.jpg` first + LookDev AOV/calibration/metrics + ALL turntables + ALL gameplay PNGs.
2. **`Gameplay, P2P & Performance Critic`** — determinism, P2P convergence & audio parity, FPS/VRAM/draw presets, CSM/N8AO/LUT3D & `chainOnBeforeCompile` safety, Web Audio hooks, test rigor.
3. **`Living World & Interactivity Critic`** — `docs/LIVING_WORLD.md`, lifecycle states, `WorldClock` reactivity, unique identity, zero fake buildings, filmstrip proof.
4. **`Architecture & Reuse Critic`** (fast, text-only — NO screenshots!) — `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, changed files.

**Pass Gate:** ALL 4 Critics return strict JSON with `verdict: "PASS"`, `averageScore >= 8.0`, every score `>= 7`, and `criticalDefects: []`.

## Stage 5 — Anti-Regression Polish Loop (Max 3 Rounds)
- **If ALL 4 Critics PASS:** Update spec status to `Approved`, present all 4 Critic scores + artifact links, and ask whether to promote baselines (`npm --prefix web run baseline:update`).
- **If ANY Critic FAILS (Round 1..3):** Route each defect to its owning `D1` Polish Domain Lead (which fans out to `D2`/`D3` micro-specialists when touching `>= 2` independent assets/files). Every Polish Lead runs `node web/tests/verify-architecture.mjs`, `node web/tests/verify-resources.mjs`, `npm --prefix web run typecheck`, and `npm --prefix web run lookdev` (plus `--asset` turntable when touching `.glb`s) and returns a `<= 25`-line handoff. `D0` runs `npm --prefix web run map` (if structure/exports changed) and full `pwsh -File verify.ps1`, then spawns **4 brand-new flat fresh-context** Critics.
- **After 3 failed rounds:** Stop looping, keep `verify.ps1` green, and escalate with all rounds' Critic JSON verdicts and artifact links.
