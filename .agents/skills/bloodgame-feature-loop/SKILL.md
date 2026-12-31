---
name: bloodgame-feature-loop
description: 8-Stage Loop v6.0 Self-Evolving Feature Factory for BloodGame. Stage 0 (Recursive Feature-Explosion DAG & Prerequisite Spawning) -> Stages 1..6 (Spec/CC0 -> Assets/8-Tile Turntable -> Locked Build/Distance-LOD1/8-Frame Motion Filmstrip -> verify.ps1 + Graph Gate -> Flat 5-Critic Panel >= 8.0 -> Bottom-Up Polish) -> Stage 7 (Mandatory Meta-Retrospective & Flow Patch).
---

# BloodGame — 8-Stage Self-Evolving Feature Loop (Loop v6.1)

Run stages in exact order (`docs/META_LOOP.md`, `docs/RECURSIVE_AGENTS.md`, `docs/FEATURE_GRAPH.json`). **Zero cheating:** never weaken budgets, skip gates, add `@ts-ignore`, self-grade, leave missing prerequisites stubbed, or advance without Stage 7 `retrospectiveApplied: true`.

> **Context Isolation (Loop v6.1):** Initialize `.bloodgame/runs/<nodeId>/` via `node scripts/context-bus.mjs init <nodeId>` and orchestrate multi-layer stages with `run_workflow` using `scripts/workflows/bloodgame_recursive.py`. Every isolated agent receives a compact Context Pack (`<= 12 KB`), returns `NEEDS_SPLIT` instead of bloating context (`> 1` asset, `> 2` files, `> 180` SLOC), and routes feedback across `leaf <-> domain <-> stage <-> critic <-> meta`.

## Stage 0 — Feature Graph Scheduling & Recursive Expansion
1. Run `node scripts/feature-graph.mjs next` (or `prompt`).
2. **`EXPAND`:** Spawn `D1 Recursive Feature Expander` to decompose the epic/feature into deep `subfeature` / `atomic-slice` nodes in `docs/FEATURE_GRAPH.json`. If a requested action requires something that does not exist yet (e.g., entering a car before a full vehicle system exists), **recursively spawn that full prerequisite subtree** (lights, doors, physics, progressive damage, audio, CC0 asset + LOD1) and wire strict `dependsOn` edges. Run `node scripts/feature-graph.mjs validate`.
3. **`RETROSPECTIVE`:** Run Stage 7 before starting ANY new feature.
4. **`DISCOVER`:** When all nodes are approved, invent the next highest-impact no-limits open-world epic aligned with `docs/ART_BIBLE.md` and `docs/P2P_100_ARCHITECTURE.md`.

## Stage 1 — Spec, Blueprint & CC0 Scout (`docs/features/<NN>-<slug>.md`)
1. Read `docs/ARCHITECTURE.md` §2, `docs/CODEBASE_MAP.json`, `docs/FLOW_RETROSPECTIVE.md`, `docs/references/*.jpg`, and `docs/features/_TEMPLATE.md`.
2. `D0` writes spec: archetype classification, Reuse-First Audit, Living World Matrix, Tier 2 ABI, audio/HUD/budgets, status `In Build`.
3. When visual/assets change, spawn `D1` Art Direction & Sourcing Planner to generate Concept Keyframes (`refs/`), add the `assets/material-palette.json` slice, lock Vista Closure / Hero Illumination / 3-Shot Matrix / Collider-to-GLB table (`>= 0.45 m`), and run `node assets/scripts/search_cc0_assets.mjs "<query>"`.

## Stage 2 — Assets & 8-Tile Turntable Gate *(skip if zero `.glb` changes)*
Read [bloodgame-art-asset](../bloodgame-art-asset/SKILL.md). Declare assets in `assets/manifest.json` -> `fetch_cc0_assets.mjs` -> fan out 1 `D2/D3` Blender 5.3 leaf per `.glb` (hard ARM occlusion, dome normals, `COLOR_0` AO, `*_lod1.glb`, zero Canvas-2D cross-card bushes or dodecahedron rocks). Each leaf runs `--only`, `verify-assets --asset`, and 8-tile `verify-turntable --asset` + `read_file` inspect. `D0` runs full turntable check + flat **`research` Turntable Critic `>= 8.0/10`**.

## Stage 3 — Two-Phase Locked Build (`3A -> 3B`), Distance LOD1 & Pre-Critic
Read [bloodgame-lookdev](../bloodgame-lookdev/SKILL.md) and `docs/SHADER_COOKBOOK.md`.
1. **3A — Lock First:** `D1 Sim/P2P Lead` builds Blood slice (`@budget(max_heap_allocs: 0)`), Tier 2 ABI parity, client particle decay in `apply_snapshot`, `*_tests.blood`, and `spatial_tests.blood`. `D1 Atmosphere/Lighting/Grade Lead` locks `06-calibration.png`, `clay`, `CSM` (`2` cascades, `PCFShadowMap`), `localLights` (`medium <= 4`, `high <= 6`), `N8AO` (`transparencyAware: false`), `Bloom 2.10`, `LUT3D`, then freezes lighting/exposure/LUT.
2. **3B — Parallel Craft:** Spawn applicable `D1` leads. Bind all `*_lod1.glb` via continuous distance-based `LOD0 -> LOD1` (sharing materials, pre-calling `setColorAt(0, white)` on any tinted pool). `D0` wires roots, runs `map`, `verify:arch`, `verify-resources`, `typecheck`, `build`, `lookdev` (`medium`, `mediumTwoCar`, `high`, `highTwoCar`).
3. **Scenario & 2-Phase P2P Lead:** Build scenario with motion/VFX filmstrip (`assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors), verify `verify-p2p.mjs`, and `read_file` every captured PNG.
4. **Unified LookDev Pre-Critic:** Flat `research` Pre-Critic inspecting all `lookdev/` + scenario PNGs + `metrics.json` -> **`>= 8.0/10`**.

## Stage 4 — Technical Gate (14 Steps)
Run `pwsh -File verify.ps1` from repo root — must exit `0` across all 14 steps (incl. `feature-graph.mjs validate`, `test-feature-graph.mjs`, tightened Light Caps `4/6`, Prompt Parity, LOD1 Share, `spatial_tests.blood`).

## Stage 5 — Flat Fresh-Context 5-Critic Panel
Spawn **5 parallel flat `research` Critics** per [CRITIC_RUBRIC.md](../../../docs/CRITIC_RUBRIC.md):
1. Visual Realism, Silhouette & Architectural Variety · 2. Animation, VFX & Tactile Game Feel · 3. Gameplay, P2P (100-Player Ready) & 60 FPS Perf · 4. Living World & Sub-Feature Completeness · 5. Architecture & Reuse (text-only).
ALL 5 must return `PASS`, `averageScore >= 8.0`, min dim `>= 7`, `criticalDefects: []`.

## Stage 6 — Serialized Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`, Max 3 Rounds)
Tag fixes `L0|L1|L2|L3` (**No-Band-Aid Rule:** `L0` edits Blender `.py` + 8-tile turntable), fix bottom-up with `before | after` diff strips, re-run Stage 4 + 5 brand-new Critics. Escalate after 3 failed rounds.

## Stage 7 — Mandatory Meta-Loop Retrospective & Flow Patch
Follow [META_LOOP.md](../../../docs/META_LOOP.md) §4: append structured retrospective entry to `docs/FLOW_RETROSPECTIVE.md`, concretely improve the weakest gate/skill/rubric/helper, record the 5-Critic scores & `retrospectiveApplied: true` in `docs/FEATURE_GRAPH.json`, run `node scripts/feature-graph.mjs validate`, commit, and push.
