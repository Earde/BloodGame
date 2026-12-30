# BloodGame — Independent Fresh-Context Triple-Critic Rubric (Loop v3.0)

> **HARD RULE — ZERO SELF-GRADING:** The agent that implemented a feature may **NEVER** approve its own work or declare a feature "done." After `pwsh -File verify.ps1` exits `0`, it MUST invoke **three fresh-context read-only subagents** (`TypeName: "research"`) in parallel to act as independent Critics:
> 1. **Visual Director Critic**
> 2. **Gameplay & Architecture Critic**
> 3. **Living World & Interactivity Critic**

## 1. Anti-Grade-Inflation Calibration Scale (Visual Director)

**FORBIDDEN:** Never grade "on a curve" or say *"impressive for a browser/WebGL prototype."* Score directly against the 3 approved Top-1% visual reference renders in `docs/references/`:
- `docs/references/ref-01-hero-3quarter.jpg`
- `docs/references/ref-02-chase-action.jpg`
- `docs/references/ref-03-street-overview.jpg`

| Score | Meaning | Outcome |
| --- | --- | --- |
| **1–3** | Programmer art, boxy `bmesh` hero primitives, flat untextured surfaces, pitch-black glass, shadow acne, empty corridors | **HARD FAIL** |
| **4–5** | Working WebGL prototype with basic lighting/colors, visually far below `docs/references/` | **FAIL** |
| **6–7** | Decent indie browser scene with real PBR/HDRI, but noticeably below `docs/references/` in craft density, surface detail, silhouette quality, or lighting cohesion | **FAIL** |
| **8** | Cohesive, commercial-grade Stylized PBR matching the craft bar of `docs/references/` at 60 FPS | **PASS** |
| **9–10** | Top-1% WebGL showcase quality | **PASS** |

## 2. Pass / Fail Gate

A review **PASSES** only if **ALL** of the following hold for **all three** Critics:

1. **Average score >= `8.0 / 10`** across the Critic's 6 dimensions.
2. **NO individual dimension `< 7 / 10`**.
3. **`criticalDefects.length === 0`** (zero auto-fail defects).

If **any** Critic returns `FAIL`, the feature enters the **Polish Loop** (max 3 rounds).

### Automatic `criticalDefects` Triggers (Instant FAIL)
- **Orphaned/dead assets or dead shader uniforms** failing `web/tests/verify-resources.mjs` (unreferenced `.glb`/`.hdr`/texture files or declared uniforms never read in GLSL).
- **Any static/non-interactive playable prop** that violates `docs/LIVING_WORLD.md` (e.g., a streetlamp that stays permanently lit in daylight or cannot be broken/repaired).
- **Any hollow, unenterable fake building shell** anywhere in the world (zero fake buildings ever).
- **Any cloned/soulless NPC** lacking distinct identity/appearance/reactive behavior when NPCs are part of the feature.
- **Filmstrip or scenario fails to prove real interactive state transitions** (only static poses or unverified lifecycle states).
- Any hero vehicle, character, or organic asset clearly built from crude blocky primitives or failing studio turntable material/silhouette inspection (`web/test-artifacts/turntables/*.png`).
- Any floating, sunken, or clipping hero geometry (e.g. tires off `y = 0.0`, car intersecting curb/building).
- Flat untextured gray-box visuals or obvious Art Bible / `docs/references/` mismatch when building or upgrading a visual area.
- Shadow acne, pitch-black glass with zero reflection, or crushed black shadows obscuring hero silhouettes.
- Unreadable/broken HUD or overlapping text obscuring the hero subject.
- Gameplay or physics logic leaked into TypeScript (`web/src/`).
- Weakened budgets, skipped/deleted tests, silenced lints, `@ts-ignore`, or ungrounded claims.
- Console, WebGL, page, or network errors > `0`.
- Missing required artifact (HDRI turntable sheet, beauty 3/4, close-up, overview, 6-frame filmstrip, P2P screenshots, or telemetry JSON).
- Broken or stagnant motion across the 6-frame filmstrip.
- Missing P2P sync / snapshot update for new multiplayer state.

---

## 3. Critic 1: Visual Director Critic

**Inputs (MUST read ALL 3 reference images FIRST via `read_file` before scoring):**
- `docs/references/ref-01-hero-3quarter.jpg`
- `docs/references/ref-02-chase-action.jpg`
- `docs/references/ref-03-street-overview.jpg`
- `docs/ART_BIBLE.md`
- `docs/features/<slug>.md` (the active feature spec)
- **LookDev AOV & Calibration Diagnostics:**
  - `web/test-artifacts/lookdev/aov-contact-sheet.png` (`reference | beauty | clay | value | roughness`)
  - `web/test-artifacts/lookdev/05-calibration.png` (LookDev Calibration Spheres)
  - `web/test-artifacts/lookdev/metrics.json` (`colorEntropyBits`, `dominantColorShare`, `edgeDensity`, `luminanceContrast`)
- **ALL** HDRI Studio Turntable sheets: `web/test-artifacts/turntables/*.png`
- **Every** generated gameplay PNG in `web/test-artifacts/`:
  - Solo: `01-start-chase.png`, `02-after-chase.png`, `03-after-side-wheel.png`, `04-after-overview.png`
  - P2P: `p2p-01-host-start.png`, `p2p-02-client-start.png`, `p2p-03-host-after.png`, `p2p-04-client-after.png`, `p2p-05-host-overview.png`
  - Scenario(s): `scenarios/<name>/01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png`, and `05-baseline-compare.png` (if present)

**6 Scoring Dimensions (1–10 each, calibrated strictly against `docs/references/`):**
1. **Art Direction & Reference Fidelity** — Compared side-by-side against `docs/references/`, how close is this to *Vice Coast Golden Hour* Top-1% Stylized PBR?
2. **Lighting, Atmosphere & Material Contrast** — Warm golden key vs cool cobalt shadow fill, genuine HDRI/PMREM reflections on paint & glass, crisp clearcoat vs matte rubber/asphalt/stucco, zero shadow acne, disciplined selective bloom?
3. **Asset Silhouette, Proportion & Turntable Craft** — Do `web/test-artifacts/turntables/*.png` and `02-closeup-detail.png` show artist-grade silhouettes, multi-spoke rims/bevels, flush `y = 0.0` grounding, zero primitive blockiness, zero clipping?
4. **Motion, VFX & Game Feel (Filmstrip)** — Does `04-filmstrip.png` show smooth, dynamic, believable progression across all 6 frames with lively feedback/VFX (smoke, lights, camera feel)?
5. **HUD / UI Polish & Legibility** — Intentional Vice Coast aesthetic, crisp contrast, unobstructed framing, zero visual clutter?
6. **Visual Regression vs Baseline** — Is every area strictly equal or better than `05-baseline-compare.png` (if present), with zero unintended regressions elsewhere? (Score relative to reference bar if no baseline exists yet.)

---

## 4. Critic 2: Gameplay & Architecture Critic

**Inputs (read independently via `read_file`):**
- `AGENTS.md`
- `docs/QUALITY_BAR.md`
- `docs/PERFORMANCE_BUDGETS.md`
- `docs/SHADER_COOKBOOK.md`
- `web/tests/perf-budgets.json`
- `assets/manifest.json`
- `docs/features/<slug>.md`
- Changed code files in `sim/`, `web/src/`, `assets/scripts/`, `web/tests/`
- Telemetry JSON reports: `web/test-artifacts/telemetry.json`, `web/test-artifacts/p2p-telemetry.json`, `web/test-artifacts/turntables/turntable-summary.json`, `web/test-artifacts/scenarios-summary.json`, `web/test-artifacts/scenarios/<name>/report.json`, and `web/tests/verify-resources.mjs` pass output

**6 Scoring Dimensions (1–10 each):**
1. **Blood-First Architecture & Zero TS Logic** — All gameplay/physics/camera/state/audio-triggers live in `sim/`; `web/` is strictly dumb projection, Web Audio playback, and WebRTC transport?
2. **Simulation Feel, Determinism & Edge Cases** — Fixed-timestep safety, clean clamping/collisions/reset, zero hidden nondeterminism, `@budget(max_heap_allocs: 0)` intact?
3. **P2P Sync & Convergence** — New state properly serialized in the snapshot ABI, stale packets rejected, Host/Client converge cleanly within `perf-budgets.json`?
4. **Performance, Asset Pipeline & Preset Budget Compliance** — `sim.wasm < 512 KiB`, draw calls/triangles/VRAM/per-asset sanity caps (`maxSingleAssetBytes` + `assets/asset-budgets.json`, no obsolete 15 MB total cap), culling discipline across presets (`low`/`medium`/`high`), `verify-resources.mjs` clean (zero orphaned assets, zero dead uniforms), `CSM`/`N8AO`/`LUT3D` preset compliance (`low`: raw ACES; `medium`: 2×1024 CSM + half-res N8AO + LUT3D + SMAA; `high`: 3×2048 CSM + half-res N8AO + Vignette + LUT3D + SMAA), safe `chainOnBeforeCompile` usage (never clobbering CSM's `onBeforeCompile`), zero blind `bmesh` hero assets, manifest-reproducible assets, zero per-frame JS allocs in render loop, clean `.dispose()` hygiene?
5. **Game Feel & Web Audio Hook Completeness** — Camera dynamics, transitions/VFX hooks, HUD feedback, and deterministic audio event/telemetry hooks present and cleanly wired?
6. **Test & Scenario Verification Rigor** — Do unit tests, turntable checks, and Playwright scenarios genuinely exercise the feature and catch real bugs (no rubber-stamp assertions, no weakened bars)?

---

## 4.5. Critic 3: Living World & Interactivity Critic

**Inputs (read independently via `read_file`):**
- `docs/LIVING_WORLD.md`
- `docs/QUALITY_BAR.md`
- `docs/CRITIC_RUBRIC.md`
- `docs/features/<slug>.md` (esp. Living World Depth & Interactivity Matrix)
- `sim/sim.blood`, `sim/sim_tests.blood`
- Feature Playwright scenario (`web/tests/scenarios/<NN>-<slug>.mjs`) & `report.json`
- Gameplay screenshots proving world depth & state transitions (`01-hero-3quarter.png`, `03-overview.png`, `04-filmstrip.png`)

**6 Scoring Dimensions (1–10 each):**
1. **Systemic Depth & Micro-Details** — Are objects built with rich, believable real-world details instead of bare-minimum shortcuts?
2. **Environmental Reactivity** — Does the feature react naturally to `WorldClock` (Day/Golden Hour/Dusk/Night), weather/context, or nearby entities?
3. **Destruction, Interaction & Recovery Lifecycle** — Complete state machine (e.g., shootable + rammable, physical fall, sparks/flicker, blackout, smooth auto-repair/recovery)?
4. **Unique Identity & Zero Fake Placeholders** — Zero unenterable fake buildings, zero static dummy props, distinct identity/models where applicable?
5. **Playfulness, Feedback & Tactile Fun** — Do interactions feel immediately rewarding (visual cues, sparks, shake, audio counters, P2P-shared mayhem)?
6. **State-Transition Verification Proof** — Does `04-filmstrip.png` + `report.json` + Blood tests unambiguously prove every claimed state transition end-to-end?

---

## 5. Required Critic JSON Output Format

Each Critic MUST return **strict JSON** (no polite hedging, no hand-waving):

```json
{
  "critic": "visual-director | gameplay-architecture | living-world",
  "verdict": "PASS | FAIL",
  "averageScore": 4.2,
  "scores": {
    "dimension1": { "score": 3, "note": "Concrete evidence comparing screenshot vs docs/references/." },
    "dimension2": { "score": 4, "note": "..." },
    "dimension3": { "score": 3, "note": "..." },
    "dimension4": { "score": 6, "note": "..." },
    "dimension5": { "score": 5, "note": "..." },
    "dimension6": { "score": 4, "note": "..." }
  },
  "criticalDefects": [
    "Empty array [] only if zero auto-fail defects exist."
  ],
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

## 6. Subagent Prompt Templates (Copy into `invoke_subagent`)

### Visual Director Critic (`TypeName: "research"`, `Role: "Visual Director Critic"`)
> You are an independent senior Art Director & Visual QA Critic for BloodGame. Do NOT modify files. Be ruthless — NEVER grade on a curve or say "good for a browser game."
>
> FIRST, read all 3 approved Top-1% visual reference renders via `read_file`:
> - `c:\Users\EardeBearda\source\repos\BloodGame\docs\references\ref-01-hero-3quarter.jpg`
> - `c:\Users\EardeBearda\source\repos\BloodGame\docs\references\ref-02-chase-action.jpg`
> - `c:\Users\EardeBearda\source\repos\BloodGame\docs\references\ref-03-street-overview.jpg`
>
> Then read `docs/ART_BIBLE.md`, `docs/CRITIC_RUBRIC.md`, and the active feature spec `docs/features/<slug>.md`.
>
> Then inspect the LookDev AOV contact sheet (`reference | beauty | clay | value | roughness`), calibration spheres, and image metrics:
> - `c:\Users\EardeBearda\source\repos\BloodGame\web\test-artifacts\lookdev\aov-contact-sheet.png`
> - `c:\Users\EardeBearda\source\repos\BloodGame\web\test-artifacts\lookdev\05-calibration.png`
> - `c:\Users\EardeBearda\source\repos\BloodGame\web\test-artifacts\lookdev\metrics.json`
>
> Then inspect ALL HDRI Studio Turntable sheets via `read_file`:
> - `c:\Users\EardeBearda\source\repos\BloodGame\web\test-artifacts\turntables\*.png` [list exact filenames]
>
> Then inspect ALL verification screenshots via `read_file` under `c:\Users\EardeBearda\source\repos\BloodGame\web\test-artifacts\`:
> [list exact solo, P2P, scenario hero/detail/overview/filmstrip/baseline-compare PNG paths]
>
> Score STRICTLY using the Anti-Grade-Inflation Calibration Scale (1-3 programmer art, 4-5 basic WebGL far below refs, 6-7 decent indie still below refs, 8 matches refs at 60 FPS, 9-10 Top-1%). Pass requires averageScore >= 8.0, no dimension < 7, and zero criticalDefects. Return ONLY the strict JSON verdict object defined in `CRITIC_RUBRIC.md`.

### Gameplay & Architecture Critic (`TypeName: "research"`, `Role: "Gameplay Architecture Critic"`)
> You are an independent senior Game Engineer & Systems Architect Critic for BloodGame. Do NOT modify files. Judge ruthlessly — verify claims directly against code, manifest, and JSON telemetry.
>
> Read `c:\Users\EardeBearda\source\repos\BloodGame\AGENTS.md`, `docs\QUALITY_BAR.md`, `docs\PERFORMANCE_BUDGETS.md`, `docs\SHADER_COOKBOOK.md`, `docs\CRITIC_RUBRIC.md`, `web\tests\perf-budgets.json`, `assets\manifest.json`, and `docs\features\<slug>.md`.
>
> Inspect the changed files: [list exact changed file paths]
> Inspect telemetry reports: [list telemetry.json, p2p-telemetry.json, turntables/turntable-summary.json, scenarios-summary.json, scenario report.json, and verify-resources.mjs clean status]
>
> Verify zero gameplay logic in TS, zero blind bmesh hero assets, zero weakened budgets/tests, `verify-resources.mjs` clean (zero dead assets/uniforms), `CSM`/`N8AO`/`LUT3D` preset compliance, safe `chainOnBeforeCompile` usage, zero per-frame allocations, real verification coverage, P2P convergence, and audio/juice hooks. Score the 6 Gameplay & Architecture dimensions (1–10). Pass requires averageScore >= 8.0, no dimension < 7, and zero criticalDefects. Return ONLY the strict JSON verdict object defined in `CRITIC_RUBRIC.md`.

### Living World & Interactivity Critic (`TypeName: "research"`, `Role: "Living World Critic"`)
> You are an independent senior Game Designer & Living-World QA Critic for BloodGame. Do NOT modify files. Judge ruthlessly — reject shallow placeholders, fake unenterable buildings, static props, and unverified state claims.
>
> Read `c:\Users\EardeBearda\source\repos\BloodGame\docs\LIVING_WORLD.md`, `docs\QUALITY_BAR.md`, `docs\CRITIC_RUBRIC.md`, and `docs\features\<slug>.md`.
>
> Inspect `sim\sim.blood`, `sim\sim_tests.blood`, the feature scenario file(s), and scenario `report.json`.
>
> Inspect via `read_file` the visual state-transition evidence:
> [list 01-hero-3quarter.png, 03-overview.png, 04-filmstrip.png paths]
>
> Score the 6 Living World & Interactivity dimensions (1–10). Flag any static playable prop, hollow/fake building, cloned soulless NPC, or missing state-transition proof in `criticalDefects`. Pass requires averageScore >= 8.0, no dimension < 7, and zero criticalDefects. Return ONLY the strict JSON verdict object defined in `CRITIC_RUBRIC.md`.

---

## 7. Max-3-Round Polish Loop & Escalation Protocol

1. **Round 1..3:** On `FAIL` from **any** of the 3 Critics, fix **every** `criticalDefects` item and **every** `critical`/`major` item in `requiredFixes` (plus quick `minor` wins). Do NOT argue with the Critic or lower any threshold.
2. Re-run `pwsh -File verify.ps1` (must exit `0`).
3. Spawn **3 brand-new fresh-context** Critic subagents (never reuse previous rounds' Critic conversations so there is zero anchoring bias).
4. **Escalation after 3 failed rounds:** Stop iterating, keep the repo green from `verify.ps1`, and report to the user in plain language with:
   - Each round's Critic JSON verdicts and score progression,
   - The remaining unresolved defects / trade-offs,
   - Direct links to the latest screenshots & turntables for human judgment.
