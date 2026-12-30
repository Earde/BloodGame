# BloodGame — Recursive Multi-Agent Tree Protocol (Loop v3.4)

> **Goal:** Visual-First Studio Pipeline — keep every agent's context window sharp, focused, and high-signal. Loop v3.4 decomposes work into a bounded recursive tree (`D0 -> D1 -> D2 -> D3`) with upfront spatial art-direction planning (`Stage 1.2` incl. Sun-on-Hero shadow corridor, horizon closure, dedicated chase cam & interior clearance), 5 disjoint visual-craft Wave B leads, strict disjoint file ownership, local verification gates before bubble-up, compact handoffs, **mandatory Stage 2.2 Dual Fresh-Context Visual Pre-Critics** (incl. `heroLighting` Sun-on-Hero telemetry), and flat fresh-context Stage 1.5 / Stage 4 Critics (**zero bar weakening:** all official Critic gates stay `>= 8.0`, min dim `>= 7`, `criticalDefects: []`).

Companion contracts: [ARCHITECTURE.md](ARCHITECTURE.md), [CODEBASE_MAP.json](CODEBASE_MAP.json), [CRITIC_RUBRIC.md](CRITIC_RUBRIC.md), and [../.agents/skills/bloodgame-feature-loop/SKILL.md](../.agents/skills/bloodgame-feature-loop/SKILL.md).

## 1. Depth Topology (Max Depth = 3)

Hard cap: **no agent at `D3` may spawn children (`D4` is forbidden).** If work feels too large at `D3`, report the split back to `D2`/`D1` so ownership is repartitioned cleanly.

```mermaid
flowchart TD
    D0["D0 Coordinator (Spec, Root Wiring, Map, verify.ps1)"]
    D0 --> D1P["D1 Art Direction & Spatial Composition Planner (Stage 1.2)"]
    D0 --> D1A["D1 Asset Domain Leads (Stage 1.5, self)"]
    D0 --> D1B["D1 Sim / P2P Lead (Wave A, self)"]
    D0 --> D1C1["D1 Sky/Lighting/Grade Lead (Wave B)"]
    D0 --> D1C2["D1 Terrain/Ocean/Dressing Lead (Wave B)"]
    D0 --> D1C3["D1 Architecture/Props Lead (Wave B)"]
    D0 --> D1C4["D1 Hero Vehicle/Materials Lead (Wave B)"]
    D0 --> D1C5["D1 VFX/HUD/LookDev Capture Lead (Wave B)"]
    D0 --> D1D["D1 Scenario & P2P Lead (Stage 2.5, self)"]
    D0 -.-> C1["Stage 1.5 6-Tile Turntable Critic (research, flat)"]
    D0 -.-> PC1["Stage 2.2 Pre-Critic A: Composition/Density/Horizon (research, flat, MANDATORY)"]
    D0 -.-> PC2["Stage 2.2 Pre-Critic B: Materials/Lighting/Hero Craft (research, flat, MANDATORY)"]
    D0 -.-> C4["Stage 4 Quad Critics x4 (research, flat)"]
    D1A --> D2A["D2 Slice / Group Leads (self)"]
    D1B --> D2B["D2 Slice / Group Leads (self)"]
    D1C1 --> D2C["D2/D3 Leaves (<= 250 SLOC)"]
    D1C2 --> D2C
    D1C3 --> D2C
    D1C4 --> D2C
    D1C5 --> D2C
    D2A --> D3A["D3 Micro-Specialists (self, 1 asset / 1-2 files)"]
    D2B --> D3B["D3 Micro-Specialists (self, 1-2 files <= 250 SLOC)"]
```

| Level | Agent Type | Responsibilities | Must NOT Do |
| --- | --- | --- | --- |
| **`D0` Coordinator** | Main session | Stage 1 Spec + Reuse-First Audit (`docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json`), `assets/manifest.json` & fetch, 1-line composition-root wiring, `npm --prefix web run map`, `pwsh -File verify.ps1`, spawning `D1` Domain Leads, and spawning **flat** Stage 1.5, Stage 2.2 Dual Pre-Critics, and Stage 4 Quad Critics. | Author large multi-file slices directly; skip Stage 1.2 / 1.5 / 2.2 / 4; self-grade; weaken any budget or Critic bar. |
| **`D1` Art Direction & Spatial Composition Planner** *(Stage 1.2)* | `TypeName: "self"` (read/plan only) | Produce the **Art Direction & Spatial Composition Blueprint** before Stage 1.5/2: macro layout, 3-shot matrix (hero 3/4, chase/action, street overview), Playable Coastal Ensemble plan, Collider-to-GLB anchor table, and per-preset draw-call budget plan. | Write game code, edit assets, edit composition roots, or raise `perf-budgets.json` / `asset-budgets.json` limits. |
| **`D1` Asset Domain Leads** *(Stage 1.5)* | `TypeName: "self"` | Own one asset domain (Architecture, Street Furniture, Coastal Nature, Hero Vehicle). Fan out to `D2`/`D3` single-asset leaves, verify material-merging draw-call discipline (`<= 4–6` material groups per architectural GLB), run 6-tile `verify-turntable.mjs --asset <list>`, and visually inspect all 6 tiles. | Edit global composition roots concurrently; edit sibling domains; absorb multiple independent leaf assets into one context. |
| **`D1` Sim / P2P Lead** *(Wave A)* | `TypeName: "self"` | Own Blood slices (`sim/game/slices/<name>/*`), Tier 2 ABI, `ffi/wasm_exports.blood`, `web/src/engine/{wasm,net}.ts`, and slice `audio.ts`. Enforce `@budget(max_heap_allocs: 0)` and sibling `*_tests.blood`. | Edit Wave B visual slices or global composition roots concurrently. |
| **`D1` Visual Craft Leads x5** *(Wave B)* | `TypeName: "self"` | Five strictly disjoint domains, each fanning out to `D2`/`D3` leaves (`<= 250` SLOC): **(1) Sky / Lighting / Grade**, **(2) Terrain / Ocean / Macro-Meso Dressing**, **(3) Enterable Architecture / Interactive Props**, **(4) Hero Vehicle / Close-Up Materials**, **(5) VFX / HUD / LookDev Capture**. | Edit sibling Visual Craft domains, composition roots, or ABI files. |
| **`D1` Scenario & P2P Lead** *(Stage 2.5)* | `TypeName: "self"` | Own scenario scripts (`web/tests/scenarios/<NN>-<slug>.mjs`) and P2P verification (`web/tests/verify-p2p.mjs`), enforcing `assertDeltaGreater`, `assertInFrame(...)` framing checks, audio telemetry, and 6-frame filmstrips. | Edit production gameplay/rendering code or relax assertions. |
| **`D2` Slice / Group Leads** | `TypeName: "self"` | Coordinate a multi-file slice or related asset group inside a `D1` domain (e.g., all palm variants, or a Blood slice + its unit tests). Spawn `D3` leaves when the fan-out trigger fires. | Edit files outside parent-assigned `OWNED_PATHS`. |
| **`D3` Micro-Specialists** | `TypeName: "self"` | Implement **1 asset** or **1–2 tightly scoped files** (`<= 250` SLOC each). Run narrow local checks and return a compact handoff. | Spawn further subagents; touch composition roots or unrelated slices. |
| **Fresh-Context Critics** | `TypeName: "research"` | Stage 1.5 6-Tile Turntable Critic, **Mandatory Stage 2.2 Dual Visual Pre-Critics** (`Pre-Critic A` + `Pre-Critic B`), and Stage 4 Quad Critics — always spawned **flat from `D0`** with zero build history. | Edit code; run under a `D1` Lead as an official gate. |

## 2. Mandatory Fan-Out Trigger ("Never-Fill-Context Rule")

Any `D0`, `D1`, or `D2` agent whose assignment spans **any** of the following **MUST** spawn child subagents (`TypeName: "self"`) in parallel (up to depth 3) rather than executing all leaf work in a single context window:

- **`>= 2` independent assets** (e.g., `streetlamp.glb` and `bench.glb` -> 2 child micro-specialists).
- **`>= 2` independent slices or files** (e.g., `environment.ts` and `vfx.ts`, or `lamps.blood` and `cafe.blood`).
- **`> ~200` SLOC across distinct concerns** (e.g., geometry + shader + tests spanning separate cohesive responsibilities).

Exceptions (keep in-place at the current node):
- Single-file tweaks under ~150 SLOC.
- 1-line composition-root registrations performed by `D0` Integrator after child agents return.
- Running read-only verification commands (`verify.ps1`, `verify:arch`, `lookdev`).

## 3. Strict Disjoint Ownership & Root Lock

Every parent **must** include explicit `OWNED_PATHS` and `FORBIDDEN_PATHS` in every child brief:

- **Zero overlap:** Two live sibling subagents may never hold overlapping write paths in `OWNED_PATHS`.
- **Composition-Root Lock:** The following files are locked during parallel fan-out and may be edited **only** by the owning Lead/Integrator *after* all child leaf agents return:
  - `sim/game/world/world.blood`
  - `web/src/app/bootstrap.ts`
  - `assets/scripts/build_all_assets.py`
- **Generated map lock:** Only `D0` / Integrator regenerates `docs/CODEBASE_MAP.json` via `npm --prefix web run map` (never hand-edit it, and never race two agents running it simultaneously).
- **ABI lock:** Tier 1 (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`) and Tier 2 (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`) changes are owned by one designated Wave A / Sim Lead and updated 1:1 on both sides.

## 4. Compact Handoff Contract (`<= 25` Lines)

Every child (`D1`, `D2`, `D3`) **must** return a compact summary of **`<= 25` lines** containing **only**:

1. **Files changed** (exact paths + created/edited)
2. **Key metrics** (SLOC per file, tris / bytes / material groups / draw calls / VRAM as applicable)
3. **Local verification** (exact command run + pass/fail + key numbers)
4. **Blockers / follow-ups** (exact error or 1-line wiring request for parent; `None` if clean)

```text
ROLE: <D1/D2/D3 Role Name>
STATUS: PASS | BLOCKED
FILES:
- <path> (new|edited, <N> SLOC)
METRICS: <tris / bytes / mat groups / draw calls / allocs / fn cc if relevant>
VERIFY:
- `<cmd>` -> PASS|FAIL (<concise result>)
WIRING_REQUEST: <1-line root registration needed, or None>
BLOCKERS: <exact blocker, or None>
```

**Never** paste full file contents, raw diffs, or long terminal logs back up the tree. Parents read files directly only when resolving a specific conflict or integrating a 1-line hook.

## 5. Local Gate Before Bubble-Up

Push failures down to the cheapest, fastest level before waking the parent:

| Level | Required Local Checks Before Returning |
| --- | --- |
| **`D3` / `D2` Asset Leaf** | Blender `--only <file.glb>` (exit `0`), `node web/tests/verify-assets.mjs --asset <file.glb>` (material-group check + bounds `minY` flush) |
| **`D3` / `D2` Blood Leaf** | `blood check` + `blood test` in `sim/` (and confirm `@budget(max_heap_allocs: 0)` on hot paths) |
| **`D3` / `D2` Web TS Leaf** | `npm --prefix web run typecheck` (plus `node web/tests/verify-resources.mjs` & `node web/tests/test-verify-resources.mjs` if touching shaders/textures/assets/resource gate) |
| **`D1` Asset Domain Lead** | `node web/tests/verify-assets.mjs --asset <list>`, `npm --prefix web run build`, 6-tile `node web/tests/verify-turntable.mjs --asset <list>` (`front34`, `side`, `rear34`, `closeup`, `night`, `top34`), visual inspect of 3×2 turntable PNGs via `read_file` |
| **`D1` Visual Craft Leads (Wave B x5)** | `node web/tests/verify-resources.mjs`, `node web/tests/test-verify-resources.mjs`, `npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev`, inspect `ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, and `metrics.json` |
| **`D1` Sim / Arch Lead** | `blood check`, `blood lint`, `blood lint --dead --entry=sim.root sim`, `blood test`, `npm --prefix web run verify:arch` |
| **`D1` Scenario & P2P Lead** | Scenario + P2P scripts enforce `assertDeltaGreater`, **`assertInFrame(...)` framing checks**, audio telemetry, preset budgets, and `0` console/WebGL errors |
| **Mandatory Stage 2.2 Dual Pre-Critics** | `D0` spawns **both** flat `research` Pre-Critics (`Pre-Critic A: Composition, Density & Horizon` + `Pre-Critic B: Materials, Lighting & Hero Craft`) inspecting LookDev artifacts + `metrics.json` **before** Stage 3. Max **2 fast ~8s LookDev micro-loops** until both return `PASS >= 7.5` with zero structural composition/lighting defects. |
| **`D0` Coordinator** | Integrator root wiring, `npm --prefix web run map`, full 14-step `pwsh -File verify.ps1` (incl. `test-verify-resources.mjs`, 6-tile `verify-turntable.mjs`, and `assertInFrame(...)`), flat Stage 1.5 & Stage 4 Critics |

*(Note: passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so parallel domain runs never corrupt the full manifest summary.)*

## 6. Fresh-Context Critics Stay Flat

To preserve impartiality and zero confirmation bias:
- **Stage 1.5 6-Tile Turntable Critic**, **Mandatory Stage 2.2 Dual Visual Pre-Critics** (`Pre-Critic A` + `Pre-Critic B`), and **Stage 4 Quad Critics** (Visual Director; Gameplay, P2P & Performance; Living World & Interactivity; Architecture & Reuse) are **ALWAYS** brand-new `TypeName: "research"` subagents spawned **directly by `D0`**.
- Critics have zero build history, zero write tools, and never inherit a `D1` Domain Lead's conversation.
- **Stage 2.2 Pre-Critics are mandatory fast pre-Stage-3 gates (`>= 7.5`, max 2 micro-loops), NOT replacements for official Stage 1.5 or Stage 4 Critics.** All `docs/CRITIC_RUBRIC.md` bars remain untouched (`averageScore >= 8.0`, every dimension `>= 7`, `criticalDefects: []`).

## 7. Ready-to-Copy Prompt Templates

### 7.1 `D1` Art Direction & Spatial Composition Planner (Stage 1.2, `TypeName: "self"`)

```text
You are **D1: Art Direction & Spatial Composition Planner** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
Follow `docs/RECURSIVE_AGENTS.md` (Loop v3.4, Stage 1.2). Read-only planning role (do NOT write game code, assets, or composition roots).

READ FIRST:
- `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- `docs/ART_BIBLE.md`, `docs/LIVING_WORLD.md`, `docs/PERFORMANCE_BUDGETS.md`, `web/tests/perf-budgets.json`
- Feature spec: `docs/features/<NN>-<slug>.md`

DELIVERABLE (write into `docs/features/<NN>-<slug>.md` § Spatial Composition Blueprint, or return compact plan if spec is locked):
1. **Macro Layout, Sightlines & Sun-on-Hero Shadow Corridor Check:** Road/coast/building zones, hero focal axis, foreground/midground/horizon layering, negative-space balance, and Golden Hour sun azimuth verifying the hero vehicle & primary boulevard receive direct raking sunlight (never buried behind East/side building shadows).
2. **Horizon Closure & Inland Density Plan:** Close both road ends and inland sightlines behind buildings with curving vistas, layered coastal headlands, rocky outcrops, and multi-tier palm groves (ban dead-straight corridors terminating in a bare hill/fog wall).
3. **3-Shot Framing Matrix:** Exact camera targets, hero screen occupancy, horizon line, and `assertInFrame(...)` anchor bounds for `01-hero-3quarter`, a **dedicated trailing rear-3/4 `02-chase-action`** camera (never reusing `01-hero-3quarter`), and `03-street-overview`.
4. **Playable Coastal Ensemble Plan:** Enterable buildings (separate tintable walls vs untinted trim/pilasters + recessed dark reflective glazing), street furniture clusters, palm/shrub organic variation (zero copy-paste rows), night emissive rhythm.
5. **Collider-to-GLB Anchor Table:** Exact Blood collider dimensions/positions mapped 1:1 to GLB bounds (`minY = 0.0`, doorway clearances, curb heights, and **`>= 0.45 m` interior vehicle/player clearance** from stools/counters/columns).
6. **Draw-Call Budget Plan:** Per-preset (`low <= 80`, `medium <= 120`, `high <= 150`) draw-call & material-group allocation (`<= 4-6` material groups per architectural GLB; instanced pools + merged static hardware).

FORBIDDEN_PATHS:
- All code (`sim/`, `web/src/`), assets (`assets/`), `web/tests/perf-budgets.json`, `docs/CRITIC_RUBRIC.md`, `docs/CODEBASE_MAP.json`.

RETURN (<= 25 lines via `send_message`): STATUS, FILES, METRICS (planned draw calls/tris by preset), VERIFY, WIRING_REQUEST, BLOCKERS.
```

### 7.2 `D1` Domain Lead (`TypeName: "self"`)

```text
You are **D1: <Domain Name> Lead** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
Follow `docs/RECURSIVE_AGENTS.md` (Loop v3.3). Max tree depth is 3 (`D0 -> D1 -> D2 -> D3`).

OBJECTIVE:
<1-3 sentences describing the domain deliverable and target visual/sim bar.>

OWNED_PATHS (ONLY edit/create inside these; partition disjoint subsets to children):
- <path or glob 1>
- <path or glob 2>

FORBIDDEN_PATHS:
- Composition roots: `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`
- `docs/CODEBASE_MAP.json` (regenerated by D0 only)
- `docs/CRITIC_RUBRIC.md` and budget JSONs
- Everything outside OWNED_PATHS

RECURSION RULE (Never-Fill-Context):
If your domain spans >= 2 independent assets, >= 2 independent slices/files, or > ~200 SLOC across distinct concerns, spawn parallel `TypeName: "self"` child subagents (`D2`/`D3`) with strictly disjoint OWNED_PATHS/FORBIDDEN_PATHS and wait for their compact handoffs. Do NOT do all leaf work in this context.

LOCAL DOMAIN GATE BEFORE RETURNING:
- Assets: `verify-assets.mjs --asset ...`, 6-tile `verify-turntable.mjs --asset ...`, `read_file` 3x2 turntable PNGs
- Visual Craft (Wave B): `verify-resources.mjs`, `test-verify-resources.mjs`, `typecheck && build && lookdev`, inspect triptych + AOV + night + closeup + calibration + `metrics.json`
- Sim/Arch: `blood check/lint/test`, `verify:arch`

RETURN:
Send a compact handoff (<= 25 lines) via `send_message`: STATUS, FILES, METRICS, VERIFY, WIRING_REQUEST, BLOCKERS.
```

### 7.3 `D2` / `D3` Micro-Specialist (`TypeName: "self"`)

```text
You are **D3: <Single Asset / File> Micro-Specialist** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
You are a leaf specialist (max depth = 3: do NOT spawn subagents).

OBJECTIVE:
<Exact single asset or 1-2 file deliverable, reusing existing primitives from docs/ARCHITECTURE.md §2.>

OWNED_PATHS (ONLY edit/create these):
- <exact file 1>
- <optional exact sibling file 2, <= 250 SLOC each>

FORBIDDEN_PATHS:
- Everything else (including composition roots, ABI files unless explicitly listed, `docs/CODEBASE_MAP.json`, `docs/CRITIC_RUBRIC.md`).

READ FIRST:
- <relevant contract, e.g. docs/ART_BIBLE.md / docs/SHADER_COOKBOOK.md / docs/ARCHITECTURE.md §2>

LOCAL VERIFICATION BEFORE RETURNING:
- <narrow command: --only <file.glb> && verify-assets.mjs --asset <file.glb> | blood check && blood test | npm --prefix web run typecheck>

RETURN:
Send a compact handoff (<= 25 lines) via `send_message`: STATUS, FILES, METRICS, VERIFY, WIRING_REQUEST, BLOCKERS. Never paste full file contents.
```

### 7.4 Stage 2.2 Mandatory Pre-Critic A — Composition, Density & Horizon (`TypeName: "research"`)

```text
You are **Stage 2.2 Pre-Critic A: Composition, Density & Horizon** for BloodGame (Loop v3.4 — MANDATORY flat fresh-context gate BEFORE Stage 3).
You have read-only tools and zero build history. Grade strictly side-by-side against `docs/references/*.jpg` and `docs/ART_BIBLE.md`.
*(This gate targets PASS >= 7.5 with zero structural composition defects; it does NOT replace Stage 4 Quad Critics at >= 8.0.)*

INSPECT (read_file):
- References: `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- Live LookDev: `web/test-artifacts/lookdev/ref-triptych-compare.png`, `web/test-artifacts/lookdev/aov-contact-sheet.png` (`clay` + `value` + `beauty`), `web/test-artifacts/lookdev/04-night-street.png`, `web/test-artifacts/lookdev/metrics.json`

CHECK:
1. Macro framing, hero placement, sightlines, distinct **dedicated trailing rear-3/4 `02-chase-action`** angle, and negative-space parity vs the 3x2 `ref-triptych-compare.png`.
2. Grounded density, interior clearance (`>= 0.45 m` from stools/columns), & coastal ensemble: zero empty road/horizon slabs, organic palm/prop variation (no copy-paste rows), `minY = 0` contact on tires/curbs/props/thresholds.
3. Horizon closure & inland backdrop (`metrics.json`): verify BOTH road ends and the inland backdrop behind buildings are framed with curving vistas/headlands/groves (never a dead-straight corridor ending in a bare hill/fog wall); check `referenceMetrics` deltas, `dominantColorShare`, `edgeDensity`, and **`upperBandJumpCount`**.
4. Night street spatial readability (`04-night-street.png`): road corridor depth, silhouette separation, lighting rhythm without dead voids.

RETURN (<= 25 lines via `send_message`):
- VERDICT: PASS | FIX_FIRST
- SCORE: <0.0-10.0> (PASS requires >= 7.5 AND zero structural composition/horizon defects)
- STRUCTURAL_DEFECTS (list or `none`)
- TOP_FIXES (max 5 bullets, each naming owning Wave B lead/file and concrete fix)
- STRONG_POINTS (max 2 bullets)
```

### 7.5 Stage 2.2 Mandatory Pre-Critic B — Materials, Lighting & Hero Craft (`TypeName: "research"`)

```text
You are **Stage 2.2 Pre-Critic B: Materials, Lighting & Hero Craft** for BloodGame (Loop v3.4 — MANDATORY flat fresh-context gate BEFORE Stage 3).
You have read-only tools and zero build history. Grade strictly side-by-side against `docs/references/*.jpg`, `docs/ART_BIBLE.md`, and `docs/SHADER_COOKBOOK.md`.
*(This gate targets PASS >= 7.5 with zero structural lighting/material defects; it does NOT replace Stage 4 Quad Critics at >= 8.0.)*

INSPECT (read_file):
- References: `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- Live LookDev: `web/test-artifacts/lookdev/ref-triptych-compare.png`, `web/test-artifacts/lookdev/aov-contact-sheet.png` (`beauty` + `roughness` + `value`), `web/test-artifacts/lookdev/04-night-street.png`, `web/test-artifacts/lookdev/05-closeup-car.png`, `web/test-artifacts/lookdev/06-calibration.png`, `web/test-artifacts/lookdev/metrics.json`

CHECK:
1. Hero craft (`05-closeup-car.png`): taillight cavities, brake discs/calipers, glass Fresnel, clearcoat vs matte tire/trim contrast, A-pillar/buttress seams, shadow grounding, zero daylight headlight bloom smudge.
2. Sun-on-Hero lighting & calibration (`metrics.json` `heroLighting`, `06-calibration.png`, `04-night-street.png`): verify **`heroLighting.heroShadowBuried === false`**, readable **`hero.meanLuminance`**, positive **`hero.warmCoolDelta`**, and sunlit **`road.meanLuminance`**; chrome horizon reflection, matte 18% gray key/fill separation, cool shadows vs warm key, selective HDR bloom (`>= 1.50`), night emissive glow vs dark glass reflection contrast.
3. Multi-material architectural tint, glazing & ORM hygiene (`aov-contact-sheet.png`): reject whole-building monochromatic `setColorAt` (walls must separate from untinted cream trim/pilasters), reject flat gray daytime windows or solid orange night slabs (require recessed dark reflective glazing over interior depth), and confirm packed ORM meshes keep scalar `roughness=1.0, metalness=1.0, color='#ffffff'`.
4. Material/exposure metrics & shading artifacts (`metrics.json`): `referenceMetrics` deltas, `colorEntropyBits`, `luminanceContrast`, **`clippedWhiteRatio`**, **`crushedBlackRatio`**, `CSM` peter-panning/acne, `N8AO` halos, flipped normals, z-fighting, flat leaf-card foliage.

RETURN (<= 25 lines via `send_message`):
- VERDICT: PASS | FIX_FIRST
- SCORE: <0.0-10.0> (PASS requires >= 7.5 AND zero structural lighting/material defects)
- STRUCTURAL_DEFECTS (list or `none`)
- TOP_FIXES (max 5 bullets, each naming owning Wave B lead/file and concrete fix)
- STRONG_POINTS (max 2 bullets)
```
