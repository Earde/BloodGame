# BloodGame — Fresh-Context 5-Critic Rubric (Loop v6.0)

> **ZERO SELF-GRADING:** After **Stage 4** (`pwsh -File verify.ps1` exits `0`), `D0` spawns **five brand-new flat `TypeName: "research"` subagents in parallel** with zero overlap and zero build history:
> 1. Visual Realism, Silhouette & Architectural Variety · 2. Animation, VFX & Tactile Game Feel · 3. Gameplay, P2P (100-Player Ready) & 60 FPS Performance · 4. Living World & Sub-Feature Completeness · 5. Architecture & Reuse (text-only).

## 1. Anti-Grade-Inflation Scale (Two-Tier Visual Bar — NEVER grade on a curve)
1. **Tier 1 — Global Craft, Lighting & Material Bar:** `docs/references/ref-01..03.jpg` (lighting harmony, warm/cool contrast, PBR separation, chamfered bevels, selective bloom `2.10`, contact AO, clean HUD).
2. **Tier 2 — Feature Composition & Archetype Bar:** `docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg` (composition, framing, layout, archetype silhouette, storytelling density).

*Non-street features:* Never penalize non-car/non-boulevard features for not being a coupe on an Art Deco street. Apply Zero Fake Buildings where buildings appear. The **`>= 8.0/10` bar never drops.**

| Score | Meaning | Outcome |
| --- | --- | --- |
| **1–3** | Programmer art, boxy `bmesh` hero primitives, Canvas-2D cross-card bushes, dodecahedron rocks, flat untextured surfaces | **HARD FAIL** |
| **4–5** | Basic working prototype, stiff anims, flat VFX, or repetitive cloned silhouettes | **FAIL** |
| **6–7** | Decent indie scene, still noticeably below `docs/references/` in animation weight, VFX layering, silhouette variety, or craft density | **FAIL** |
| **8** | Cohesive, commercial-grade Stylized PBR with fluid motion, layered VFX & 60+ FPS (`medium` & `high`) | **PASS** |
| **9–10** | Top-1% WebGL showcase quality | **PASS** |

## 2. Pass / Fail Gate & Auto-Fail `criticalDefects`
**PASS** requires for **ALL 5 Critics**: `averageScore >= 8.0`, **no dimension `< 7`**, and **`criticalDefects: []`**. Any `FAIL` enters **Stage 6 Polish** (max 3 rounds). After ALL 5 pass, **Stage 7 Meta-Loop Retrospective** is mandatory before advancing (`docs/META_LOOP.md`).

**Instant `criticalDefects` triggers:**
- Arch/ABI/Map/Graph gate failure (`verify-architecture.mjs`, `scripts/feature-graph.mjs validate`, stale `CODEBASE_MAP.json`, SLOC/CC breach, layer/slice violation, dead file, ABI mismatch).
- Orphaned assets, dead shader uniforms, or GLSL/clock safety violations (`verify-resources.mjs`).
- **Canvas-2D cross-card bushes or dodecahedron low-poly rocks** inside any new or overhauled environment slice.
- **Cloned architectural districts** (`< 3` distinct silhouette/facade variants when introducing or overhauling buildings).
- **Stiff/raw-trig animation or flat single-cone/donut-billboard VFX** on hero combat, character, or vehicle actions.
- **Unexpanded implicit dependencies / stubbed sub-features** (leaving a required vehicle/door/weapon/prop missing or placeholder instead of spawning its DAG subtree).
- Static/non-interactive playable prop, hollow fake building shell, or soulless clone NPC.
- Floating, sunken, or clipping hero/actor/prop geometry (tires/feet/bases, walls, weapons, curbs).
- Shadow acne, pitch-black glass with zero reflection, or crushed shadows burying hero silhouettes.
- Broken/overlapping HUD obscuring the hero or active gameplay; gameplay/physics leaked into TS.
- `preserveDrawingBuffer: true` forced unconditionally in production, `N8AO transparencyAware: true`, or re-introducing the retired `low` tier.
- Weakened budgets, skipped/deleted tests, silenced lints, `@ts-ignore`, console/WebGL/page/request/glTF errors `> 0`, missing required artifacts, or stagnant filmstrip motion.

## 3. Critic Charters (6 Dimensions Each, 1–10)

### Critic 1 — Visual Realism, Silhouette & Architectural Variety (`research`)
**Inputs (read BOTH reference tiers FIRST via `read_file`):** `docs/references/ref-01..03.jpg`, `docs/features/<NN>-<slug>/refs/*.jpg`, `docs/ART_BIBLE.md`, feature spec, `web/test-artifacts/lookdev/{ref-triptych-compare,aov-contact-sheet,04-night-street,05-closeup-car,06-calibration}.png` + `metrics.json`, ALL turntables, solo (`01..04`), P2P, and scenario PNGs.
1. Art Direction & Reference Fidelity · 2. Lighting, Atmosphere & Material Contrast · 3. Organic Silhouettes, Bevels & Prop Realism (zero Canvas bushes / boxy rocks) · 4. Architectural Variety (`>= 3` distinct facade silhouettes where applicable, zero tint-cloned districts) · 5. HUD / UI Polish & Framing (`assertBoxInFrame`, L0 signage legibility) · 6. Visual Regression vs Baseline.

### Critic 2 — Animation, VFX & Tactile Game Feel (`research`) *(NEW in v6.0)*
**Inputs:** `docs/ART_BIBLE.md`, feature spec, relevant animation/VFX files (`assets/scripts/slices/character/`, `web/src/slices/**/vfx*.ts`, audio hooks), ALL scenario filmstrips (`04-filmstrip.png`, `01-hero-3quarter.png`, `02-closeup-detail.png`), `report.json` audio/delta telemetry.
1. Weight Transfer, Foot Grounding & Secondary Motion · 2. Transition Smoothness (idle/walk/sprint/aim/door/enter-car blends) · 3. Combat/Impact Kinetics (recoil, hitstop, melee follow-through, surface reactions) · 4. VFX Layering & Realism (multi-stage smoke, tracers, brass, sparks, light pulses, decals — zero flat cones/donuts) · 5. Audio Punch, Timing & Spatial Parity · 6. Motion Filmstrip Proof (clear frame-to-frame state evolution).

### Critic 3 — Gameplay, P2P (100-Player Ready) & 60 FPS Performance (`research`)
**Inputs:** `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/P2P_100_ARCHITECTURE.md`, `docs/SHADER_COOKBOOK.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, spec, changed sim/render/audio/test files, telemetry JSONs, `verify-assets` + `verify-resources` output.
1. Simulation Feel, Determinism & `@budget(max_heap_allocs: 0)` · 2. P2P Sync, 100-Player Delta Readiness & Audio Parity · 3. **`medium` & `high` Only** Budgets (`medium`, `mediumTwoCar`, `high`, `highTwoCar`, distance `LOD1`, `sim.wasm < 512 KiB`, `<= 8 MB`/GLB, `.dispose()`) · 4. GPU Pass & Shader Efficiency (zero `transparencyAware`, 2 CSM cascades, `PCFShadowMap`, `preserveDrawingBuffer` webdriver-only, PointLight caps `4/6`, zero shader stalls) · 5. Web Audio Hook Completeness · 6. Scenario & Unit Test Rigor (`assertDeltaGreater`, `assertBoxInFrame`).

### Critic 4 — Living World, No-Limits Interactivity & Sub-Feature Completeness (`research`)
**Inputs:** `docs/LIVING_WORLD.md`, `docs/META_LOOP.md`, `docs/FEATURE_GRAPH.json`, `docs/QUALITY_BAR.md`, feature spec, relevant `sim/` slices & `*_tests.blood`, scenario + `report.json`, `01/03/04` PNGs.
1. Systemic Depth & Micro-Details · 2. Environmental Reactivity (`WorldClock`/Context) · 3. Destruction, Interaction & Recovery Lifecycle · 4. Sub-Feature & Prerequisite Completeness (no stubbed/missing dependencies!) · 5. Unique Identity & No-Limits Playfulness · 6. State-Transition Verification Proof.

### Critic 5 — Architecture, Modularity & Reuse (`research`, Text-Only — NO Screenshots!)
**Inputs:** `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `docs/FEATURE_GRAPH.json`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, feature spec, changed source files.
1. Vertical Slice Cohesion & Discoverability · 2. Primitive Reuse & Zero Copy-Paste · 3. File SLOC, Blood CC & Low Blast Radius (`<= 450` prod, `<= 300` roots, `<= 800` tests, `cc <= 30`, `exprs <= 1000`) · 4. Layer Isolation & Zero Dead Code · 5. Two-Tier ABI & Registry Hygiene · 6. Parallel-Safe Ownership, Fresh `CODEBASE_MAP.json` & Valid `FEATURE_GRAPH.json`.

## 4. Strict Critic JSON Output
```json
{
  "critic": "visual-realism | animation-vfx-feel | gameplay-p2p-perf | living-world-completeness | architecture-reuse",
  "verdict": "PASS | FAIL",
  "averageScore": 8.2,
  "scores": {
    "dimension1": { "score": 8, "note": "Concrete evidence from files/screenshots/reports." },
    "dimension2": { "score": 8, "note": "..." },
    "dimension3": { "score": 8, "note": "..." },
    "dimension4": { "score": 8, "note": "..." },
    "dimension5": { "score": 8, "note": "..." },
    "dimension6": { "score": 9, "note": "..." }
  },
  "criticalDefects": [],
  "requiredFixes": [
    { "severity": "critical | major | minor", "layer": "L0 | L1 | L2 | L3", "area": "path or screenshot", "issue": "Observable defect", "recommendation": "Actionable fix" }
  ]
}
```

## 5. Stage 6 — Bottom-Up Polish (Max 3 Rounds) & Stage 7 Meta-Loop
1. **Rounds 1–3:** Tag every `requiredFix` with **one** layer (`L0` Blender/Rig/UV/Bake | `L1` Material/Shader | `L2` Lighting/Grade | `L3` Composition/VFX/Anim/HUD/Sim). **No-Band-Aid Rule:** `L0` edits Blender `.py` + re-runs `--only`/`--asset` 8-tile turntable. Fix strictly bottom-up (`L0 -> L1 -> L2 -> L3`) with `before | after` diff strips.
2. Re-run `pwsh -File verify.ps1` (exit `0`), then spawn **5 brand-new fresh-context** Critics.
3. **After 3 failed rounds:** Stop, keep `verify.ps1` green, and escalate with all rounds' Critic JSONs, unresolved defects, and artifact links.
4. **After ALL 5 PASS:** Execute **Stage 7** ([META_LOOP.md](META_LOOP.md) §4) before starting any new feature.
