---
name: bloodgame-feature-loop
description: 6-Stage Loop v5.5 Feature Factory for BloodGame (any archetype). Stages 1 (Spec + Keyframes + Palette + CC0 Scout) -> 2 (Assets + 8-Tile Turntable Critic) -> 3 (3A Lock -> 3B Parallel Craft + Unified LookDev Pre-Critic >= 8.0 + Scenario/2-Phase P2P) -> 4 (14-Step verify.ps1 + Light Cap / Prompt Parity / LOD1 Share) -> 5 (Flat Quad Critics >= 8.0) -> 6 (L0->L3 Bottom-Up Polish).
---

# BloodGame — 6-Stage Feature Loop (Loop v5.5)

Run stages in exact order (`docs/RECURSIVE_AGENTS.md` §1 for archetype applicability, `D0->D3` fan-out, root lock, and `<= 25`-line handoffs). **Zero cheating:** never weaken budgets, skip gates, add `@ts-ignore`, or self-grade.

## Stage 1 — Spec, Blueprint & CC0 Scout (`docs/features/<NN>-<slug>.md`)
1. Read `docs/ARCHITECTURE.md` §2, `docs/CODEBASE_MAP.json`, `docs/references/*.jpg`, and `docs/features/_TEMPLATE.md`.
2. `D0` writes spec: archetype classification, Reuse-First Audit, Living World Matrix (sub-slices if multi-system), Tier 2 ABI, audio/HUD/budgets, status `In Build`.
3. When visual/assets change, spawn **`D1` Art Direction & Sourcing Planner** ([RECURSIVE_AGENTS.md](../../../docs/RECURSIVE_AGENTS.md) §6.1) to generate Concept Keyframes (`refs/{ref-hero,ref-detail,ref-overview}.jpg`), add the `assets/material-palette.json` slice (dielectric sRGB `[38, 230]`, `256 px/m`), lock Vista Closure / Hero Illumination / 3-Shot Matrix / Collider-to-GLB table (`>= 0.45 m`), and run `node assets/scripts/search_cc0_assets.mjs "<query>"` for the CC0 Sourcing Table.

## Stage 2 — Assets & 8-Tile Turntable Gate *(skip if zero `.glb` changes)*
Read [bloodgame-art-asset](../bloodgame-art-asset/SKILL.md). Declare assets in `assets/manifest.json` -> `node assets/scripts/fetch_cc0_assets.mjs` -> fan out 1 `D2/D3` Blender 5.3 leaf per `.glb` (using `docs/ARCHITECTURE.md` §2 helpers, hard ARM `wire_gltf_occlusion`, L0 signage glyph checks, `<= 4–6` mats/building). Each leaf runs `--only`, `verify-assets --asset`, and 8-tile `verify-turntable --asset`, inspects its tiles via `read_file` (up to 2 refinements) before bubbling up. `D0` wires 1-line `build_all_assets.py` entries, runs full `verify-assets`, `test-verify-assets`, `build`, `verify-turntable`, and spawns a **flat `research` Turntable Critic** (`>= 8.0/10` per asset, `0` critical) before Stage 3.

## Stage 3 — Two-Phase Locked Build (`3A -> 3B`) & Unified Pre-Critic
Read [bloodgame-lookdev](../bloodgame-lookdev/SKILL.md) and `docs/SHADER_COOKBOOK.md`. Roots stay locked until leaves return.
1. **3A — Lock First:** `D1 Sim/P2P Lead` builds Blood slice (`sim.core`, `@budget(max_heap_allocs: 0)`), updates both sides of Tier 2 ABI (`BASE_TELEMETRY_FLOATS` + `wasm_exports.blood` smoke arrays), steps client transient particles in `world.apply_snapshot`, writes `*_tests.blood`, and updates the automated Boulevard↔Feature spatial clearance test (`sim/game/world/spatial_tests.blood`). `D1 Atmosphere/Lighting/Grade Lead` locks `06-calibration.png`, `clay` AOV, `heroShadowBuried === false`, `CSM`, `localLights` (staying within the multi-slice cap: `medium <= 6`, `high <= 10`), `Bloom 2.10`, `LUT3D`, and distinct cameras, then **freezes** lighting/exposure/LUT.
2. **3B — Parallel Craft vs Frozen Baseline:** Spawn applicable `D1` leads (Materials/Env, Arch/Props w/ Blood-emitted lights & pools, Hero Subject, Water/VFX/HUD). **Mandatory `LOD1` budget-reclamation:** whenever `lowTwoCar` tris exceed **`85%`** of `presets.low.maxTriangles` (`255k / 300k`), export and bind `*_lod1.glb` variants (`export_lod1_glb`, preserving required mesh names) on `low` tier. `D0` wires 1-line root hooks, runs `npm --prefix web run map`, `verify:arch`, `verify-resources`, `test-verify-resources`, `typecheck`, `build`, and `lookdev` (`lowTwoCar`, `mediumTwoCar`, 8-corner `assertBoxInFrame`).
3. **Scenario & 2-Phase P2P Lead (BEFORE Pre-Critic):** Build `web/tests/scenarios/<NN>-<slug>.mjs` (`01..03.png`, 6-frame `04-filmstrip.png` w/ `48px` footer, `assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors), verify 2-phase `verify-p2p.mjs` (`zeroAccidentalDriftBreaks` + live sync + audio parity + particle decay), and **`read_file` every captured scenario PNG** (check zero foreground head/body occlusion, zero clipped hero signage, zero unrelated prompts during closeup shots).
4. **Full-Evidence Unified LookDev Pre-Critic** *(when visual/HUD changes)*: `D0` spawns 1 flat `research` Pre-Critic ([RECURSIVE_AGENTS.md](../../../docs/RECURSIVE_AGENTS.md) §6.4) inspecting BOTH `lookdev/` PNGs + `metrics.json` AND `00-core-sandbox/04-filmstrip.png` + `<NN>-<slug>/*.png`. Require **`>= 8.0/10` + hard-passing `metrics.json`** (`heroShadowBuried: false`, `roughnessAov.stdDev >= 0.12`, `zoneHistogram`, `cameraDistinctness`, `calibration`) with zero structural defects before Stage 4.

## Stage 4 — Technical Gate (14 Steps)
Run `pwsh -File verify.ps1` from repo root — must exit `0` across all 14 steps (including automated multi-slice `createLocalLightManager` cap enforcement `medium <= 6`, `high <= 10`, Loop v5.5 `checkPromptParity` and `checkLod1TextureShare` gates in `web/tests/verify-architecture.mjs`, and `sim/game/world/spatial_tests.blood` clearance assertions).

## Stage 5 — Flat Fresh-Context Quad Critics
Set spec status to `In Critic Review`. Spawn **4 parallel flat `research` Critics** per [CRITIC_RUBRIC.md](../../../docs/CRITIC_RUBRIC.md) §5 (Visual Director; Gameplay/P2P/Perf; Living World; Architecture/Reuse text-only). ALL 4 must return `PASS`, `averageScore >= 8.0`, min dim `>= 7`, `criticalDefects: []`.

## Stage 6 — Serialized Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`, Max 3 Rounds)
- **All 4 PASS:** Mark spec `Approved`, report scores + artifact links, ask before running `baseline:update`.
- **Any FAIL:** Follow `docs/CRITIC_RUBRIC.md` §6 — tag fixes `L0|L1|L2|L3` (**No-Band-Aid Rule:** `L0` edits Blender `.py` + re-runs 8-tile turntable), fix bottom-up with `before | after` diff strips, re-run `map`/`verify.ps1` (plus Stage 3 Pre-Critic if visual structure changed), and invoke **4 brand-new Critics**. Escalate after 3 failed rounds.
