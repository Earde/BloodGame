# BloodGame — Independent Fresh-Context Quad-Critic Rubric (Loop v5.1)

> **HARD RULE — ZERO SELF-GRADING:** The agent that implemented a feature may **NEVER** approve its own work or declare a feature "done." After `pwsh -File verify.ps1` exits `0`, it MUST invoke **four fresh-context read-only subagents** (`TypeName: "research"`) in parallel with zero-overlap charters:
> 1. **Visual Director Critic**
> 2. **Gameplay, P2P & Performance Critic**
> 3. **Living World & Interactivity Critic**
> 4. **Architecture & Reuse Critic** (fast, text-only — no screenshots)

## 1. Anti-Grade-Inflation Calibration Scale (Visual Director — Two-Tier Visual Bar)

**FORBIDDEN:** Never grade "on a curve" or say *"impressive for a browser/WebGL prototype."* Grade every feature strictly against our **Two-Tier Visual Bar** (both tiers enforce `>= 8.0/10`, zero weakening):

1. **Tier 1 — Global Craft, Lighting & Material Bar (`docs/references/`):**
   - `docs/references/ref-01-hero-3quarter.jpg`
   - `docs/references/ref-02-chase-action.jpg`
   - `docs/references/ref-03-street-overview.jpg`
   *Governs Stylized PBR craft quality across ALL features:* lighting harmony, warm-vs-cool contrast, PBR roughness/metal/clearcoat separation, chamfered bevel silhouettes, selective HDR bloom (`DEFAULT_BLOOM_THRESHOLD = 2.10`, floor `>= 1.50`), contact AO, and clean HUD legibility.
2. **Tier 2 — Feature Composition & Archetype Bar (`docs/features/<NN>-<slug>/refs/`):**
   - `docs/features/<NN>-<slug>/refs/ref-hero.jpg`
   - `docs/features/<NN>-<slug>/refs/ref-detail.jpg`
   - `docs/features/<NN>-<slug>/refs/ref-overview.jpg`
   *(Generated in Stage 1.2 via `image-generator`, style-locked to Tier 1.)* *Governs composition, framing, spatial layout, silhouette archetype, and storytelling density for the specific feature.*

### 1.1 Resolving Non-Street Features (Zero Boulevard Contradiction)
Never penalize a non-car or non-boulevard feature (**characters/NPCs, weapons/combat, enterable interiors, boats/aircraft, weather, HUD/menus, props**) for not being a coupe on an Art Deco street:
- Score **craft, lighting, materials & polish** against **Tier 1** (`docs/references/ref-01..03.jpg` + `docs/ART_BIBLE.md` §4.2).
- Score **composition, framing, layout & archetype fidelity** against **Tier 2** (`docs/features/<NN>-<slug>/refs/*.jpg` + `docs/features/<NN>-<slug>.md`).
- Apply the **Zero Fake Buildings** rule only where buildings appear — non-street features seal sightlines via interior walls/ceilings/framed windows or natural/civic vista closure. The **`>= 8.0/10` pass bar is never lowered.**

| Score | Meaning | Outcome |
| --- | --- | --- |
| **1–3** | Programmer art, boxy `bmesh` hero primitives, flat untextured surfaces, pitch-black glass, shadow acne, empty corridors | **HARD FAIL** |
| **4–5** | Working WebGL prototype with basic lighting/colors, visually far below `docs/references/` | **FAIL** |
| **6–7** | Decent indie browser scene with real PBR/HDRI, but noticeably below `docs/references/` in craft density, surface detail, silhouette quality, or lighting cohesion | **FAIL** |
| **8** | Cohesive, commercial-grade Stylized PBR matching the craft bar of `docs/references/` at 60 FPS | **PASS** |
| **9–10** | Top-1% WebGL showcase quality | **PASS** |

## 2. Pass / Fail Gate

A review **PASSES** only if **ALL** of the following hold for **all four** Critics:

1. **Average score >= `8.0 / 10`** across the Critic's 6 dimensions.
2. **NO individual dimension `< 7 / 10`**.
3. **`criticalDefects.length === 0`** (zero auto-fail defects).

If **any** Critic returns `FAIL`, the feature enters the **Polish Loop** (max 3 rounds).

### Automatic `criticalDefects` Triggers (Instant FAIL)
- **Architecture/ABI/Map gate failure** (`web/tests/verify-architecture.mjs` non-zero, stale `docs/CODEBASE_MAP.json`, SLOC/CC breach, cross-slice import, core-to-game/engine-to-slice/lib-to-slice violation, dead source file, or ABI mismatch).
- **Orphaned/dead assets or dead shader uniforms** failing `web/tests/verify-resources.mjs`.
- **Any static/non-interactive playable prop** violating `docs/LIVING_WORLD.md`.
- **Any hollow, unenterable fake building shell** anywhere in the world.
- **Any cloned/soulless NPC** lacking distinct identity/appearance/reactive behavior when NPCs are part of the feature.
- **Filmstrip or scenario fails to prove real interactive state transitions**.
- Crude blocky hero primitives or failing studio turntable material/silhouette inspection (`web/test-artifacts/turntables/*.png`).
- Floating, sunken, or clipping hero/actor/prop geometry (e.g. tires/feet/bases off ground, characters clipping through walls/floors, misaligned held weapons, car intersecting curb/building).
- Flat untextured gray-box visuals or obvious Art Bible / `docs/references/` mismatch.
- Shadow acne, pitch-black glass with zero reflection, or crushed black shadows obscuring hero silhouettes.
- Broken or non-functional UI/menus/prompts, unreadable/overlapping HUD obscuring the hero subject or active gameplay.
- Gameplay or physics logic leaked into TypeScript (`web/src/`).
- Weakened budgets, skipped/deleted tests, silenced lints, `@ts-ignore`, or ungrounded claims.
- Console, WebGL, page, or network errors > `0`.
- Missing required artifact (turntable sheet, beauty 3/4, close-up, overview, 6-frame filmstrip, P2P screenshots, or telemetry JSON).
- Broken or stagnant motion across the 6-frame filmstrip.
- Missing P2P sync / snapshot update for new multiplayer state.

---

## 3. Critic 1: Visual Director Critic

**Inputs (MUST read both tiers FIRST via `read_file` before scoring):**
- **Tier 1 Global Craft Bar:** `docs/references/ref-01-hero-3quarter.jpg`, `ref-02-chase-action.jpg`, `ref-03-street-overview.jpg`
- **Tier 2 Feature Composition Bar:** `docs/features/<NN>-<slug>/refs/ref-hero.jpg`, `ref-detail.jpg`, `ref-overview.jpg` (when present)
- `docs/ART_BIBLE.md`, `docs/features/<NN>-<slug>.md`
- `web/test-artifacts/lookdev/ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, `metrics.json` (`referenceMetrics`, `heroLighting`)
- ALL `web/test-artifacts/turntables/*.png`
- ALL gameplay PNGs: solo (`01`..`04`), P2P (`p2p-01`..`p2p-05`), scenarios (`01`..`04` + `05-baseline-compare.png` if present)

**6 Scoring Dimensions (1–10 each, calibrated strictly against `docs/references/`):**
1. **Art Direction & Reference Fidelity**
2. **Lighting, Atmosphere & Material Contrast**
3. **Asset Silhouette, Proportion & Turntable Craft** (incl. L0 signage glyph legibility & hard ARM `occlusionTexture`)
4. **Motion, VFX & Game Feel (Filmstrip)** (incl. crisp ballistic sparks/smoke & unobstructed `48px` caption footer)
5. **HUD / UI Polish & Legibility** (incl. 8-corner `assertBoxInFrame` hero clearance — zero cropped corners)
6. **Visual Regression vs Baseline**

---

## 4. Critic 2: Gameplay, P2P & Performance Critic

> Scope is strictly gameplay feel, determinism, P2P sync, performance/presets, and audio/test rigor. Structural modularity, SLOC/CC, layer boundaries, reuse, and ABI/map hygiene are audited by **Critic 4** (zero overlap).

**Inputs (read independently via `read_file`):**
- `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/SHADER_COOKBOOK.md`
- `web/tests/perf-budgets.json`, `assets/manifest.json`, `docs/features/<slug>.md`
- Changed gameplay/sim/render/audio code files in `sim/`, `web/src/`, `web/tests/`
- Telemetry JSON reports: `telemetry.json`, `p2p-telemetry.json`, `turntables/turntable-summary.json`, `scenarios-summary.json`, `scenarios/<name>/report.json`, **`verify-assets.mjs` + `test-verify-assets.mjs` output** (normal-map blue channel, `COLOR_0` non-uniformity, UV span, archetype material caps), and `verify-resources.mjs` pass output

**6 Scoring Dimensions (1–10 each):**
1. **Simulation Feel, Determinism & Edge Cases** — Fixed-timestep safety, clean clamps/collisions/reset, zero hidden nondeterminism, `@budget(max_heap_allocs: 0)` intact?
2. **P2P Sync, Convergence & Audio Parity** — New state serialized cleanly in snapshot ABI, stale/NaN packets rejected, Host/Client converge within `perf-budgets.json`, two-phase P2P check (`zeroAccidentalDriftBreaks` + live interactions + client particle decay), zero double-SFX on Client?
3. **FPS, Draw-Call, Triangle & VRAM Preset Compliance** — `sim.wasm < 512 KiB`, draw calls/triangles/VRAM/per-asset caps (`<= 8 MB`) clean across `low`/`lowTwoCar`/`medium`/`mediumTwoCar`/`high`, zero per-frame JS allocs, clean `.dispose()` hygiene?
4. **Rendering Pipeline & Shader Safety** — `CSM`/`N8AO`/`LUT3D` preset compliance (`low`: raw ACES; `medium`: `2×1024` CSM `maxFar` `120m` + half-res N8AO + Bloom `2.10` + LUT3D + SMAA + `localLights` `6`; `high`: `3×2048` CSM `maxFar` `160m` + half-res N8AO + Bloom `2.10` + Vignette + LUT3D + SMAA + `localLights` `10`), safe `chainOnBeforeCompile`, zero dead uniforms (`verify-resources.mjs`), hard ARM `occlusionTexture` + `test-verify-assets.mjs` pass, manifest-reproducible assets?
5. **Game Feel & Web Audio Hook Completeness** — Camera dynamics, transitions/VFX hooks, HUD feedback, and deterministic audio event counters cleanly wired?
6. **Scenario & Unit Test Rigor** — Do unit tests, turntables, and Playwright scenarios (`assertDeltaGreater`, error checks) genuinely catch regressions without rubber-stamping?

---

## 5. Critic 3: Living World & Interactivity Critic

**Inputs (read independently via `read_file`):**
- `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`
- Relevant `sim/` slice/world files & `*_tests.blood`
- Feature Playwright scenario (`web/tests/scenarios/<NN>-<slug>.mjs`) & `report.json`
- Visual state-transition proof: `01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`

**6 Scoring Dimensions (1–10 each — evaluate systemic depth appropriate to the feature archetype):**
1. **Systemic Depth & Micro-Details** (e.g. vehicles: physics/lights/wear; weapons: recoil/impacts/ammo/reload; NPCs: schedules/reactions/roles; interiors: containers/switches/lighting; UI: live state reactivity)
2. **Environmental Reactivity (`WorldClock`/Context)**
3. **Destruction, Interaction & Recovery Lifecycle** (or action/feedback/state-reset lifecycle for HUD/system features, incl. live Blood-emitted light/pool shutoff & client transient particle decay inside `world.apply_snapshot`)
4. **Unique Identity & Zero Fake Placeholders** (zero fake buildings, zero clone NPCs, zero dead decorative stubs)
5. **Playfulness, Feedback & Tactile Fun**
6. **State-Transition Verification Proof**

---

## 6. Critic 4: Architecture & Reuse Critic (Fast, Text-Only)

> Do **NOT** read screenshots. Audit structure, reuse, boundaries, and discoverability directly from code, `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, and `web/test-artifacts/arch-report.json`.

**Inputs (read independently via `read_file`):**
- `docs/ARCHITECTURE.md`
- `docs/CODEBASE_MAP.json`
- `web/tests/arch-budgets.json`
- `web/test-artifacts/arch-report.json`
- `docs/features/<slug>.md` (Reuse-First Audit & ownership plan)
- Changed source files (and `git diff --stat` if applicable)

**6 Scoring Dimensions (1–10 each):**
1. **Vertical Slice Cohesion & Discoverability** — Does new work live in cohesive, self-contained slice directories matching `docs/ARCHITECTURE.md` §4 without scattering logic?
2. **Primitive Reuse & Zero Copy-Paste** — Did the change reuse `sim/core/*`, `web/src/engine/*`, and `assets/scripts/lib/*` (incl. `texture_utils.{pack_rgba_png,load_image_np}`, `blender_utils.{rounded_rect_pts,make_bmesh_beveled_box}`) instead of duplicating math, collision, state machines, pools, light anchors/curves, or Blender helpers?
3. **File SLOC, Blood CC & Low Blast Radius** — Are all files cleanly below `arch-budgets.json` caps (`450` prod, `300` roots, `800` tests, `cc <= 30`, `exprs <= 1000`) with minimal changes to composition roots?
4. **Layer Isolation & Zero Dead Code** — Strict Blood/TS/Python layer boundaries intact, zero TS gameplay logic, zero `@ts-ignore`, zero dead `.ts`/`.py` files, `blood lint --dead --entry=sim.root sim` at `0`?
5. **Two-Tier ABI & Registry Hygiene** — Protocol vs World ABI cleanly separated and mirrored 1:1 (incl. `BASE_TELEMETRY_FLOATS` & `wasm_exports.blood` smoke-test array sizes), `flags`/`input_bits` reserved ranges respected, instance/slice registries minimal?
6. **Parallel-Safe Ownership & `CODEBASE_MAP.json` Accuracy** — Disjoint file ownership respected across specialists, `docs/CODEBASE_MAP.json` fresh and structural-only (no volatile counts)?

---

## 7. Required Critic JSON Output Format

Each Critic MUST return **strict JSON** (no polite hedging, no hand-waving):

```json
{
  "critic": "visual-director | gameplay-p2p-perf | living-world | architecture-reuse",
  "verdict": "PASS | FAIL",
  "averageScore": 4.2,
  "scores": {
    "dimension1": { "score": 3, "note": "Concrete evidence grounded in files/screenshots/reports." },
    "dimension2": { "score": 4, "note": "..." },
    "dimension3": { "score": 3, "note": "..." },
    "dimension4": { "score": 6, "note": "..." },
    "dimension5": { "score": 5, "note": "..." },
    "dimension6": { "score": 4, "note": "..." }
  },
  "criticalDefects": [],
  "requiredFixes": [
    {
      "severity": "critical | major | minor",
      "area": "path/to/file or screenshot name",
      "issue": "Exact observable problem",
      "recommendation": "Specific, actionable fix"
    }
  ]
}
```

---

## 8. Subagent Prompt Templates (Copy into `invoke_subagent`)

### Visual Director Critic (`TypeName: "research"`, `Role: "Visual Director Critic"`)
> You are an independent senior Art Director & Visual QA Critic for BloodGame. Do NOT modify files. Be ruthless — NEVER grade on a curve or say "good for a browser game."
> FIRST read the **Two-Tier Visual Bar**: Tier 1 Global Craft Bar (`docs/references/ref-01-hero-3quarter.jpg`, `ref-02-chase-action.jpg`, `ref-03-street-overview.jpg`) + Tier 2 Feature Composition Bar (`docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg` when present), then `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<NN>-<slug>.md`, LookDev artifacts (`web/test-artifacts/lookdev/ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, `metrics.json` incl. `referenceMetrics` & `heroLighting`), ALL `web/test-artifacts/turntables/*.png`, and ALL solo/P2P/scenario PNGs.
> Score craft/lighting/materials strictly against Tier 1 and composition/archetype strictly against Tier 2 (8 = matches bar at 60 FPS; never penalize non-street features for not being a car on a boulevard). Pass requires `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`. Return ONLY the strict JSON verdict object defined in `docs/CRITIC_RUBRIC.md`.

### Gameplay, P2P & Performance Critic (`TypeName: "research"`, `Role: "Gameplay P2P Perf Critic"`)
> You are an independent senior Game Engineer & Performance Critic for BloodGame. Do NOT modify files. Focus strictly on simulation feel/determinism, P2P convergence & audio parity, FPS/draw/triangle/VRAM presets, CSM/N8AO/LUT3D & `chainOnBeforeCompile` safety, Web Audio hooks, and test rigor (Critic 4 handles architecture/reuse/SLOC/ABI).
> Read `docs/QUALITY_BAR.md`, `docs/PERFORMANCE_BUDGETS.md`, `docs/SHADER_COOKBOOK.md`, `docs/CRITIC_RUBRIC.md`, `web/tests/perf-budgets.json`, `assets/manifest.json`, `docs/features/<slug>.md`, changed files, and all telemetry JSON reports + `verify-assets.mjs`/`test-verify-assets.mjs` + `verify-resources.mjs` output.
> Pass requires `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`. Return ONLY the strict JSON verdict object defined in `docs/CRITIC_RUBRIC.md`.

### Living World & Interactivity Critic (`TypeName: "research"`, `Role: "Living World Critic"`)
> You are an independent senior Game Designer & Living-World QA Critic for BloodGame. Do NOT modify files. Reject shallow placeholders, fake unenterable buildings, static props, and unverified state claims.
> Read `docs/LIVING_WORLD.md`, `docs/QUALITY_BAR.md`, `docs/CRITIC_RUBRIC.md`, `docs/features/<slug>.md`, relevant `sim/` files & `*_tests.blood`, scenario script & `report.json`, and state-transition PNGs (`01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`).
> Pass requires `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`. Return ONLY the strict JSON verdict object defined in `docs/CRITIC_RUBRIC.md`.

### Architecture & Reuse Critic (`TypeName: "research"`, `Role: "Architecture Reuse Critic"`)
> You are an independent Principal Architect Critic for BloodGame. Do NOT modify files and do NOT read screenshots (text-only fast audit).
> Read `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.json`, `docs/CRITIC_RUBRIC.md`, `web/tests/arch-budgets.json`, `web/test-artifacts/arch-report.json`, and `docs/features/<slug>.md`. Inspect the changed source files across `sim/`, `web/src/`, and `assets/scripts/`.
> Score the 6 Architecture & Reuse dimensions (1–10): (1) Vertical Slice Cohesion & Discoverability, (2) Primitive Reuse & Zero Copy-Paste, (3) File SLOC / Blood CC / Low Blast Radius, (4) Layer Isolation & Zero Dead Code, (5) Two-Tier ABI & Registry Hygiene, (6) Parallel-Safe Ownership & `CODEBASE_MAP.json` Accuracy.
> Flag any copied helper that already exists in `sim.core`/`engine`/`lib`, bloated composition root, layer violation, ABI drift, or stale map in `criticalDefects`/`requiredFixes`. Pass requires `averageScore >= 8.0`, no dimension `< 7`, `criticalDefects: []`. Return ONLY the strict JSON verdict object defined in `docs/CRITIC_RUBRIC.md`.

---

## 9. Max-3-Round Polish Loop & Escalation Protocol

1. **Round 1..3:** On `FAIL` from **any** of the 4 Critics, fix **every** `criticalDefects` item and **every** `critical`/`major` item in `requiredFixes` (plus quick `minor` wins). Do NOT argue with the Critic or lower any threshold.
2. Re-run `pwsh -File verify.ps1` (must exit `0`).
3. Spawn **4 brand-new fresh-context** Critic subagents (never reuse previous rounds' Critic conversations).
4. **Escalation after 3 failed rounds:** Stop iterating, keep the repo green from `verify.ps1`, and report to the user with each round's Critic JSON verdicts, remaining unresolved defects, and direct links to the latest artifacts.
