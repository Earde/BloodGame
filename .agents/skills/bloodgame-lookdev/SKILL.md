---
name: bloodgame-lookdev
description: Loop v5.1 Two-Phase Locked LookDev workflow (3A Atmosphere/Lighting/Clay Lock -> 3B Parallel Craft vs frozen baseline), lowTwoCar/mediumTwoCar + 8-corner assertBoxInFrame gates, AOV contact sheet, calibration spheres, metrics.json gates, and Unified LookDev Pre-Critic (>= 8.0/10).
---

# BloodGame — Two-Phase Locked LookDev (Loop v5.1)

Never tweak 10 knobs at once. Work in two locked phases using `npm --prefix web run lookdev` (~8s):
- **3A (Lock First):** Blood Sim + Atmosphere/Lighting/Calibration & `clay` lock (`06-calibration.png`, `heroShadowBuried: false`, sun azimuth, distinct cameras).
- **3B (Parallel Craft vs Frozen Baseline):** Materials, Env, Arch/Props (lights/pools driven strictly from Blood state), Hero, Water, VFX & HUD without changing frozen lighting/exposure/LUT.

Read `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, and `docs/PERFORMANCE_BUDGETS.md` §2 first.

## Capture Command & Artifacts (`web/test-artifacts/lookdev/`)
```powershell
node web/tests/verify-resources.mjs && node web/tests/test-verify-resources.mjs && npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev
```
Outputs: **`ref-triptych-compare.png`** (3×2 ref vs live), **`aov-contact-sheet.png`** (`beauty | clay | value | roughness | normal | albedo | ao`), **`04-night-street.png`**, **`05-closeup-car.png`**, **`06-calibration.png`** (chrome, 18% matte gray, glossy, clearcoat), and **`metrics.json`**.

## Bottom-Up Inspection Layers (`A -> D`, side-by-side with `docs/references/` via `read_file`)
- **A — Form & Composition (`clay` + triptych):** Instant silhouettes, deterministic organic variation, flush `minY` contact, 8-corner **`assertBoxInFrame`** (hero/chase/overview), **`lowTwoCar`** & **`mediumTwoCar`** budgets, unobstructed HUD. *Exit rule:* fix `clay` before tuning bloom/LUT.
- **B — Materials & Grounding (`roughness` + `05-closeup-car`):** Matte (`0.82–0.95`) vs clearcoat (`1.0`, `0.05–0.08`) vs chrome/alloy; dielectrics in `sRGB [38, 230]` (`256 px/m`); `roughnessAov.stdDev >= 0.12`; packed ORM scalar guard (`1, 1, '#fff'`); seam dressing; dome-normal foliage.
- **C — Lighting, Shadows & Grade (`beauty` + `value` + `04-night` + `06-calibration`):** Warm golden key vs cobalt fill; crisp night pools vs dark reflective glass; chrome horizon & 18% gray key/fill separation; `CSM` (`120m/160m`), `localLights` (`6/10` driven from Blood — broken lamps zero both light & pool same-frame), cobalt `N8AO`, height fog/Mie, `AgX` + `LUT3D` + sRGB `SMAA`, `Bloom 2.10` (`>= 1.50`).
- **D — Event VFX & Audio:** Procedural `vfx-atlas.ts` (curl-flow + age erosion; zero circular blobs), streaked sparks/spray, emissives `<= 5.0`, distinct Blood seq counters per audio cue.

## `metrics.json` Gates & Diagnostics
| Metric | Healthy / Gate | Fix When Failing |
| --- | --- | --- |
| `heroLighting.heroShadowBuried` | **`false`** (`clayHero >= 0.40`, `warmCoolDelta >= -0.04`) | Adjust sun azimuth/elevation or interior key light in 3A |
| `roughnessAov.stdDev` | **`>= 0.12`** (hard gate) | Fix ORM scalar guards, palette contrast, clearcoat/matte split |
| `zoneHistogram` | `crushed < 0.08`, `clipped < 0.10` (hard gate) | Fix exposure, `sRGB [38,230]`, sky/IBL fill, emissive `<= 5.0` |
| `cameraDistinctness` | `dist >= 2.0m` or `yaw >= 0.35rad` (hard gate) | Reposition dedicated Shot 2 camera in 3A |
| `calibrationStats` | `grey [0.16..0.70]`, `chromeContrast >= 0.20` (hard gate) | Fix HDRI/PMREM/sun exposure in 3A |
| `referenceMetrics` deltas | Track entropy/contrast/edge/luma close to refs | Fix lighting/composition/density before post-FX |
| `upperBandJumpCount` | Low (no sky banding or flat horizon seam) | Smooth sky shader + add horizon dressing |

## Stage 3 Full-Evidence Unified LookDev Pre-Critic
Run the Scenario & P2P Lead BEFORE the Pre-Critic. `D0` spawns **1 flat `research` Pre-Critic** ([RECURSIVE_AGENTS.md](../../../docs/RECURSIVE_AGENTS.md) §6.4) inspecting BOTH `lookdev/` PNGs + `metrics.json` AND `00-core-sandbox/04-filmstrip.png` + `<NN>-<slug>/*.png`. Require **`>= 8.0/10`** + hard-passing `metrics.json` + zero structural defects (incl. zero cel-outline plinth AO, zero donut smoke rings, zero head occlusion/clipped signage, crisp AgX red bloom, dark-state unlit globes, full-perimeter coastal landside grounding with **zero floating pier**, curving road vista closure, tracked `edgeDensityRatio`, close-up prop `>= 15%` viewport height). Tag fixes `L0|L1|L2|L3` (`L0` edits Blender `.py`).
