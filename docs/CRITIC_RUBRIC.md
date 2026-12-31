# BloodGame — Fresh-Context Quad-Critic Rubric (Loop v5.1)

> **ZERO SELF-GRADING:** After **Stage 4** (`pwsh -File verify.ps1` exits `0`), `D0` spawns **four brand-new flat `TypeName: "research"` subagents in parallel** with zero overlap and zero build history:
> 1. Visual Director · 2. Gameplay, P2P & Performance · 3. Living World & Interactivity · 4. Architecture & Reuse (text-only).

## 1. Anti-Grade-Inflation Scale (Two-Tier Visual Bar — NEVER grade on a curve)
1. **Tier 1 — Global Craft, Lighting & Material Bar:** `docs/references/ref-01..03.jpg` (lighting harmony, warm/cool contrast, PBR separation, chamfered bevels, selective bloom `2.10` / `>= 1.50`, contact AO, clean HUD).
2. **Tier 2 — Feature Composition & Archetype Bar:** `docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg` (composition, framing, layout, archetype silhouette, storytelling density).

*Non-street features:* Never penalize non-car/non-boulevard features (NPCs, weapons, interiors, aircraft, UI, props) for not being a coupe on an Art Deco street. Apply Zero Fake Buildings only where buildings appear. The **`>= 8.0/10` bar never drops.**

| Score | Meaning | Outcome |
| --- | --- | --- |
| **1–3** | Programmer art, boxy `bmesh` hero primitives, flat untextured surfaces, black glass, shadow acne, empty corridors | **HARD FAIL** |
| **4–5** | Basic working prototype, visually far below `docs/references/` | **FAIL** |
| **6–7** | Decent indie scene with PBR/HDRI, still noticeably below `docs/references/` in craft density, silhouette, or lighting cohesion | **FAIL** |
| **8** | Cohesive, commercial-grade Stylized PBR matching `docs/references/` at 60 FPS | **PASS** |
| **9–10** | Top-1% WebGL showcase quality | **PASS** |

## 2. Pass / Fail Gate & Auto-Fail `criticalDefects`
**PASS** requires for **ALL 4 Critics**: `averageScore >= 8.0`, **no dimension `< 7`**, and **`criticalDefects: []`**. Any `FAIL` enters **Stage 6 Polish** (max 3 rounds).

**Instant `criticalDefects` triggers:**
- Arch/ABI/Map gate failure (`verify-architecture.mjs`, stale `CODEBASE_MAP.json`, SLOC/CC breach, layer/slice violation, dead file, ABI mismatch).
- Orphaned assets, dead shader uniforms, or GLSL/clock safety violations (`verify-resources.mjs`).
- Any static/non-interactive playable prop, hollow fake building shell, or soulless clone NPC.
- Filmstrip/scenario fails to prove real interactive state transitions.
- Blocky hero primitives or failing Stage 2 8-tile turntable inspection.
- Floating, sunken, or clipping hero/actor/prop geometry (tires/feet/bases, walls, weapons, curbs).
- Flat gray-box visuals or obvious `ART_BIBLE.md` / `docs/references/` mismatch.
- Shadow acne, pitch-black glass with zero reflection, or crushed shadows burying hero silhouettes.
- Broken/unreadable/overlapping HUD obscuring the hero or active gameplay.
- Gameplay/physics logic leaked into TS (`web/src/`).
- Weakened budgets, skipped/deleted tests, silenced lints, `@ts-ignore`, or ungrounded claims.
- Console, WebGL, page, request, or glTF errors `> 0`.
- Missing required artifacts (turntables, beauty 3/4, close-up, overview, 6-frame filmstrip, P2P shots, telemetry JSON).
- Stagnant motion across the 6-frame filmstrip, or missing P2P sync for new multiplayer state.

## 3. Critic Charters (6 Dimensions Each, 1–10)

### Critic 1 — Visual Director (`research`)
**Inputs (read BOTH reference tiers FIRST via `read_file`):** `docs/references/ref-01..03.jpg`, `docs/features/<NN>-<slug>/refs/*.jpg` (when present), `docs/ART_BIBLE.md`, `docs/features/<NN>-<slug>.md`, `web/test-artifacts/lookdev/{ref-triptych-compare,aov-contact-sheet,04-night-street,05-closeup-car,06-calibration}.png` + `metrics.json`, ALL `web/test-artifacts/turntables/*.png`, ALL solo (`01..04`), P2P (`p2p-01..05`), and scenario PNGs.
1. Art Direction & Reference Fidelity · 2. Lighting, Atmosphere & Material Contrast · 3. Asset Silhouette, Proportion & Turntable Craft (incl. L0 signage glyph legibility & hard ARM `occlusionTexture`) · 4. Motion, VFX & Game Feel (Filmstrip — crisp sparks/smoke, unobstructed `48px` footer) · 5. HUD / UI Polish & Legibility (incl. 8-corner `assertBoxInFrame` clearance) · 6. Visual Regression vs Baseline.

### Critic 2 — Gameplay, P2P & Performance (`research`)
*(Zero overlap with Critic 4 on modularity/SLOC/ABI/reuse.)*
**Inputs:** `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/SHADER_COOKBOOK.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, feature spec, changed sim/render/audio/test files, telemetry JSONs (`telemetry`, `p2p-telemetry`, `turntable-summary`, `scenarios-summary`, scenario `report.json`), `verify-assets` + `test-verify-assets` + `verify-resources` output.
1. Simulation Feel, Determinism & Edge Cases (`@budget(max_heap_allocs: 0)`) · 2. P2P Sync, Convergence & Audio Parity (2-phase check: `zeroAccidentalDriftBreaks` + live sync + client particle decay, zero double-SFX) · 3. FPS, Draw-Call, Triangle & VRAM Presets (`low`/`lowTwoCar`/`medium`/`mediumTwoCar`/`high`, `sim.wasm < 512 KiB`, `<= 8 MB`/asset, `.dispose()`) · 4. Rendering Pipeline & Shader Safety ([PERFORMANCE_BUDGETS.md](PERFORMANCE_BUDGETS.md) §2, `chainOnBeforeCompile`, zero dead uniforms, hard ARM occlusion, manifest reproducibility) · 5. Game Feel & Web Audio Hook Completeness · 6. Scenario & Unit Test Rigor (`assertDeltaGreater`, `assertBoxInFrame`, real regression checks).

### Critic 3 — Living World & Interactivity (`research`)
**Inputs:** `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, feature spec, relevant `sim/` slices & `*_tests.blood`, scenario script & `report.json`, `01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`.
1. Systemic Depth & Micro-Details · 2. Environmental Reactivity (`WorldClock`/Context) · 3. Destruction, Interaction & Recovery Lifecycle (incl. live Blood-driven light/pool shutoff & client particle decay in `world.apply_snapshot`) · 4. Unique Identity & Zero Fake Placeholders · 5. Playfulness, Feedback & Tactile Fun · 6. State-Transition Verification Proof.

### Critic 4 — Architecture & Reuse (`research`, Text-Only — NO Screenshots!)
**Inputs:** `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, feature spec, changed source files.
1. Vertical Slice Cohesion & Discoverability · 2. Primitive Reuse & Zero Copy-Paste (vs `ARCHITECTURE.md` §2; no duplicated light anchors/curves) · 3. File SLOC, Blood CC & Low Blast Radius (`<= 450` prod, `<= 300` roots, `<= 800` tests, `cc <= 30`, `exprs <= 1000`) · 4. Layer Isolation & Zero Dead Code (no TS gameplay, no `@ts-ignore`, `blood lint --dead` = `0`) · 5. Two-Tier ABI & Registry Hygiene (incl. `BASE_TELEMETRY_FLOATS` & `wasm_exports.blood` smoke arrays) · 6. Parallel-Safe Ownership & Fresh `CODEBASE_MAP.json`.

## 4. Strict Critic JSON Output
```json
{
  "critic": "visual-director | gameplay-p2p-perf | living-world | architecture-reuse",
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

## 5. Subagent Prompt Templates (Copy into `invoke_subagent`)
- **Visual Director (`TypeName: "research"`):** *"Independent senior Art Director Critic for BloodGame. Do NOT edit files or grade on a curve. First read Tier 1 (`docs/references/ref-01..03.jpg`) + Tier 2 (`docs/features/<NN>-<slug>/refs/*.jpg`), then `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, feature spec, all LookDev PNGs + `metrics.json`, ALL 8-tile turntables, and ALL solo/P2P/scenario PNGs. Score Critic 1's 6 dimensions strictly (`>= 8.0`, min `>= 7`, `criticalDefects: []`). Return ONLY strict JSON per §4."*
- **Gameplay, P2P & Perf (`TypeName: "research"`):** *"Independent senior Game Engineer & Perf Critic for BloodGame. Do NOT edit files. Audit strictly Critic 2's scope (Critic 4 handles architecture/SLOC/ABI/reuse). Read `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/SHADER_COOKBOOK.md`, `docs/CRITIC_RUBRIC.md`, `perf-budgets.json`, `manifest.json`, spec, changed files, telemetry JSONs, `verify-assets`/`test-verify-assets`/`verify-resources` output. Pass: `>= 8.0`, min `>= 7`, `criticalDefects: []`. Return ONLY strict JSON per §4."*
- **Living World (`TypeName: "research"`):** *"Independent senior Game Designer & Living-World Critic for BloodGame. Do NOT edit files. Reject placeholders, fake shells, static props, and unverified claims. Read `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/CRITIC_RUBRIC.md`, spec, relevant `sim/` + `*_tests.blood`, scenario + `report.json`, and `01/03/04` PNGs. Pass: `>= 8.0`, min `>= 7`, `criticalDefects: []`. Return ONLY strict JSON per §4."*
- **Architecture & Reuse (`TypeName: "research"`):** *"Independent Principal Architect Critic for BloodGame. Do NOT edit files or read screenshots (text-only). Read `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `docs/CRITIC_RUBRIC.md`, `arch-budgets.json`, `arch-report.json`, spec, and changed source files. Score Critic 4's 6 dimensions, flagging copied helpers, bloated roots, layer violations, ABI drift, or stale map. Pass: `>= 8.0`, min `>= 7`, `criticalDefects: []`. Return ONLY strict JSON per §4."*

## 6. Stage 6 — Bottom-Up Polish Loop (Max 3 Rounds) & Escalation
1. **Rounds 1–3:** Tag every `requiredFix` with **one** layer (`L0` Blender/UV/Bake | `L1` Material/Shader | `L2` Lighting/Grade | `L3` Composition/VFX/HUD/Sim). **No-Band-Aid Rule:** `L0` fixes edit Blender `.py` + re-run `--only`/`--asset` 8-tile turntable (never TS overrides). Fix all `critical`/`major` (+ quick `minor`) strictly bottom-up (`L0 -> L1 -> L2 -> L3`) with `before | after` diff strips.
2. Re-run `pwsh -File verify.ps1` (exit `0`), then spawn **4 brand-new fresh-context** Critics (never reuse prior Critics).
3. **After 3 failed rounds:** Stop, keep `verify.ps1` green, and escalate with all rounds' Critic JSON verdicts, unresolved defects, and artifact links.
