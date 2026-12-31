# BloodGame — Recursive Multi-Agent Tree Protocol (Loop v5.1)

> **Goal:** First-Pass 8.5+ Feature Factory — keep every agent's context window sharp, focused, and high-signal for **any** GTA-Online feature. Loop v5.0 extends the bounded recursive tree (`D0 -> D1 -> D2 -> D3`) with **Stage 1.2 Concept Keyframes** (`docs/features/<NN>-<slug>/refs/`) + **palette contract** (`assets/material-palette.json`), **Stage 1.3 CC0 Sourcing Scout** (`search_cc0_assets.mjs`), **Stage 1.5 Leaf Self-Turntable Micro-Loop** (up to 2 self-refinements on 8-tile turntables before bubbling up), **Two-Phase Locked LookDev (`2A -> 2B`)**, **Mandatory Stage 2.2 Dual Pre-Critics (`>= 8.0/10`)**, flat fresh-context Stage 1.5 / Stage 4 Critics (Two-Tier Visual Bar), and **Serialized Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`) with No-Band-Aid Rule** (**zero bar weakening:** all official Critic gates stay `>= 8.0`, min dim `>= 7`, `criticalDefects: []`).

Companion contracts: [ARCHITECTURE.md](ARCHITECTURE.md), [CODEBASE_MAP.json](CODEBASE_MAP.json), [CRITIC_RUBRIC.md](CRITIC_RUBRIC.md), and [../.agents/skills/bloodgame-feature-loop/SKILL.md](../.agents/skills/bloodgame-feature-loop/SKILL.md).

## 1. Depth Topology (Max Depth = 3)

Hard cap: **no agent at `D3` may spawn children (`D4` is forbidden).** If work feels too large at `D3`, report the split back to `D2`/`D1` so ownership is repartitioned cleanly.

```mermaid
flowchart TD
    D0["D0 Coordinator (Spec, Root Wiring, Map, verify.ps1)"]
    D0 --> D1P["D1 Art Direction & Spatial Planner (Stage 1.2, if visual)"]
    D0 --> D1A["D1 Asset Domain Leads (Stage 1.5, if .glb changed)"]
    D0 --> D1B["D1 Sim / P2P Lead (Wave A, if sim/P2P changed)"]
    D0 --> D1C1["D1 Atmosphere/Lighting/Grade Lead (Wave B)"]
    D0 --> D1C2["D1 Environment/World/Interior Lead (Wave B)"]
    D0 --> D1C3["D1 Interactive Arch & Props Lead (Wave B)"]
    D0 --> D1C4["D1 Hero Subject & Close-Up Lead (Wave B)"]
    D0 --> D1C5["D1 VFX/HUD/LookDev Capture Lead (Wave B)"]
    D0 --> D1D["D1 Scenario & P2P Lead (Stage 2.5, self)"]
    D0 -.-> C1["Stage 1.5 8-Tile Live-Pipeline Turntable Critic (research, flat)"]
    D0 -.-> PC1["Stage 2.2 Pre-Critic A: Composition/Framing/Closure (research, flat)"]
    D0 -.-> PC2["Stage 2.2 Pre-Critic B: Materials/Lighting/Hero Craft (research, flat)"]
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

### 1.1 Feature Classification & Stage Applicability Matrix

Every feature declares its archetype(s) in Stage 1 (`docs/features/<NN>-<slug>.md`) so stages scale to the feature without skipping rigor or forcing irrelevant vehicle/coastal steps:

| Archetype | Stage 1 Spec | Stage 1.2 Plan & Keyframes | Stage 1.3 Scout | Stage 1.5 Assets | Wave A Sim/P2P | Wave B Visual Domains (spawn applicable subset) | Stage 2.2 Pre-Critics | Stage 2.5 / 3 / 4 / 5 |
| --- | :---: | :---: | :---: | :---: | :---: | :--- | :---: | :---: |
| **`vehicle`** (cars, boats, bikes, aircraft) | Always | Always | If `.glb` | If `.glb` | Always | Atmosphere, Hero Subject, VFX/HUD | Always | Always |
| **`character-npc`** (player, ped, AI, rig) | Always | Always | If `.glb` | If `.glb` | Always | Hero Subject, Atmosphere/Props, VFX/HUD | Always | Always |
| **`weapon-combat`** (guns, melee, throwables) | Always | Always | If `.glb` | If `.glb` | Always | Hero Subject, VFX/HUD, World Props (impacts) | Always | Always |
| **`architecture-interior`** (buildings, rooms, doors) | Always | Always | If `.glb` | If `.glb` | Always | Environment/Interior, Interactive Arch & Props, Atmosphere | Always | Always |
| **`world-prop-env`** (street/nature/weather/time) | Always | Always | If `.glb` | If `.glb` | Always | Atmosphere, Environment/World, Interactive Props, VFX | Always | Always |
| **`gameplay-system-ui-audio`** (HUD, menus, modes, economy) | Always | If UI/visual | N/A if no `.glb` | N/A if no `.glb` | Always | VFX/HUD/Audio (skip unaffected 3D leads) | If UI/visual | Always |

*Always mandatory regardless of archetype:* **Stage 1 Spec**, **Stage 2.5 Scenario (`assertDeltaGreater` + `assertBoxInFrame` 8-corner bbox framing where spatial)**, **Stage 3 14-Step `verify.ps1`**, **Stage 4 Flat Fresh-Context Quad Critics (`>= 8.0`, min dim `>= 7`, `criticalDefects: []`)**, and **Stage 5 Max-3-Round Polish Loop**.

| Level | Agent Type | Responsibilities | Must NOT Do |
| --- | --- | --- | --- |
| **`D0` Coordinator** | Main session | Stage 1 Spec + Reuse-First Audit (`docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json`), `assets/manifest.json` & fetch, 1-line composition-root wiring, `npm --prefix web run map`, `pwsh -File verify.ps1`, spawning `D1` Domain Leads, and spawning **flat** Stage 1.5, Stage 2.2 Dual Pre-Critics, and Stage 4 Quad Critics. | Author large multi-file slices directly; skip mandatory stages; self-grade; weaken any budget or Critic bar. |
| **`D1` Art Direction & Spatial Planner** *(Stage 1.2 + 1.3)* | `TypeName: "self"` (read/plan + concept refs) | Generate 2–3 style-locked Concept Keyframes via `image-generator` into `docs/features/<NN>-<slug>/refs/`, run Stage 1.3 CC0 Sourcing Scout (`node assets/scripts/search_cc0_assets.mjs`) when `.glb` assets are needed, write the **Canonical Material Palette Slice** (`assets/material-palette.json`: dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, `256 px/m`), **Vista & Density Closure**, hero illumination check, Collider-to-GLB anchor table (`>= 0.45 m` clearance), and per-preset draw-call budget plan (`low <= 120`, `medium <= 200`, `high <= 280`). | Write game code, edit Blender `.py` builders, edit composition roots, or raise `perf-budgets.json` / `asset-budgets.json` limits. |
| **`D1` Asset Domain Leads** *(Stage 1.5)* | `TypeName: "self"` | Own one asset domain (Vehicles, Characters/NPCs, Weapons/Equipment, Architecture/Interiors, World Props/Nature). Fan out to `D2`/`D3` single-asset leaves using Blender 5.3 helpers (`make_beveled_box`, `apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `downscale_scene_images(max_dim=1024)`, `export_lod1_glb`, `wire_gltf_occlusion`, `make_clearcoat_paint_mat(coat_weight=1.0)`, dielectric Fresnel glass, `assets/material-palette.json`), verify material-merging draw-call discipline (`<= 4–6` material groups per architectural GLB), confirm each leaf ran its **self-turntable micro-loop**, run `verify-assets.mjs` + `test-verify-assets.mjs`, and inspect all 8-tile domain sheets. | Edit global composition roots concurrently; edit sibling domains; absorb multiple independent leaf assets into one context. |
| **`D1` Sim / P2P Lead** *(Stage 2A — Wave A)* | `TypeName: "self"` | Own Blood slices (`sim/game/slices/<name>/*`), Tier 2 ABI, `ffi/wasm_exports.blood`, `web/src/engine/{wasm,net}.ts`, and slice `audio.ts`. Enforce `@budget(max_heap_allocs: 0)` and sibling `*_tests.blood`. | Edit Stage 2B visual slices or global composition roots concurrently. |
| **`D1` Visual Craft Leads (up to 5)** *(Stage 2A Lock -> Stage 2B Parallel)* | `TypeName: "self"` | **Stage 2A:** Atmosphere/Lighting/Grade Lead locks `06-calibration.png`, `clay` AOV, `heroLighting.heroShadowBuried === false`, sun azimuth, and distinct hero/action cameras FIRST. **Stage 2B:** Spawn only the applicable subset (Materials, Environment/World/Interior, Interactive Arch & Props, Hero Subject, Water/VFX/HUD) working against the **FROZEN** lighting/exposure/LUT baseline, fanning out to `D2`/`D3` leaves (`<= 250` SLOC). | Change frozen lighting/exposure/LUT knobs during Stage 2B; edit sibling domains, composition roots, or ABI files. |
| **`D1` Scenario & P2P Lead** *(Stage 2.5)* | `TypeName: "self"` | Own scenario scripts (`web/tests/scenarios/<NN>-<slug>.mjs`) and P2P verification (`web/tests/verify-p2p.mjs`), enforcing `assertDeltaGreater`, 8-corner **`assertBoxInFrame(...)` framing checks** (for spatial shots), two-phase P2P checks (`zeroAccidentalDriftBreaks` + live interactions + audio parity + particle decay), audio telemetry, and 6-frame filmstrips (dedicated `48px` footer bar). | Edit production gameplay/rendering code or relax assertions. |
| **`D2` Slice / Group Leads** | `TypeName: "self"` | Coordinate a multi-file slice or related asset group inside a `D1` domain (e.g., all palm variants, or a Blood slice + its unit tests). Spawn `D3` leaves when the fan-out trigger fires. | Edit files outside parent-assigned `OWNED_PATHS`. |
| **`D3` Micro-Specialists** | `TypeName: "self"` | Implement **1 asset** or **1–2 tightly scoped files** (`<= 250` SLOC each). Run narrow local checks and return a compact handoff. | Spawn further subagents; touch composition roots or unrelated slices. |
| **Fresh-Context Critics** | `TypeName: "research"` | Stage 1.5 **8-Tile Live-Pipeline** Turntable Critic, **Mandatory Stage 2.2 Dual Visual Pre-Critics** (`Pre-Critic A` + `Pre-Critic B`, **`>= 8.0/10`**), and Stage 4 Quad Critics — always spawned **flat from `D0`** with zero build history. Stage 5 Critic `requiredFix` items carry a single layer tag (`L0|L1|L2|L3`). | Edit code; run under a `D1` Lead as an official gate. |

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
| **`D3` / `D2` Asset Leaf** | Blender `--only <file.glb>` (exit `0`), `node web/tests/verify-assets.mjs --asset <file.glb>` (material-group check + bounds `minY` flush), **AND 8-tile `node web/tests/verify-turntable.mjs --asset <file.glb>`**, visually inspecting all 8 tiles via `read_file` with **up to 2 self-refinements** before bubbling up |
| **`D3` / `D2` Blood Leaf** | `blood check` + `blood test` in `sim/` (and confirm `@budget(max_heap_allocs: 0)` on hot paths) |
| **`D3` / `D2` Web TS Leaf** | `npm --prefix web run typecheck` (plus `node web/tests/verify-resources.mjs` & `node web/tests/test-verify-resources.mjs` if touching shaders/textures/assets/resource gate) |
| **`D1` Asset Domain Lead** | `node web/tests/verify-assets.mjs --asset <list>` (hard ARM `occlusionTexture` gate), `node web/tests/test-verify-assets.mjs`, `npm --prefix web run build`, **8-tile live-pipeline `createRenderPipeline`** `node web/tests/verify-turntable.mjs --asset <list>` (`front34`, `side + 1.8m scale bar`, `rear34`, `closeup` [incl. L0 signage glyph legibility], `night`, `top34`, `clay`, `roughness`) w/ occupancy/clip/crush checks, visual inspect via `read_file` |
| **`D1` Visual Craft Leads (Stage 2A -> 2B)** | `node web/tests/verify-resources.mjs`, `node web/tests/test-verify-resources.mjs`, `npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev` (enforces `lowTwoCar` + `mediumTwoCar` + 8-corner `assertBoxInFrame`), inspect `ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, and `metrics.json` (Stage 2B leaves lighting/exposure/LUT frozen!) |
| **`D1` Sim / Arch Lead** | `blood check`, `blood lint`, `blood lint --dead --entry=sim.root sim`, `blood test`, `npm --prefix web run verify:arch` |
| **`D1` Scenario & P2P Lead** | Scenario + P2P scripts enforce `assertDeltaGreater`, **`assertInFrame(...)` framing checks**, audio telemetry, preset budgets, and `0` console/WebGL errors |
| **Mandatory Stage 2.2 Dual Pre-Critics** | `D0` spawns **both** flat `research` Pre-Critics (`Pre-Critic A: Composition, Framing & Closure` + `Pre-Critic B: Materials, Lighting & Hero Craft`) inspecting LookDev artifacts + `metrics.json` **before** Stage 3. Both must return **`PASS >= 8.0/10`** + hard-passing `metrics.json` (`heroShadowBuried: false`, `roughnessAov.stdDev >= 0.12`, `zoneHistogram`, `cameraDistinctness`, `calibration` spheres). |
| **`D0` Coordinator** | Integrator root wiring, `npm --prefix web run map`, full 14-step `pwsh -File verify.ps1` (incl. `test-verify-resources.mjs`, **8-tile** `verify-turntable.mjs`, and `assertInFrame(...)`), flat Stage 1.5 & Stage 4 Critics, **Stage 5 serialized `L0 -> L1 -> L2 -> L3` polish** with automatic `before | after` diff strips |

*(Note: passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so parallel domain runs never corrupt the full manifest summary.)*

## 6. Fresh-Context Critics Stay Flat

To preserve impartiality and zero confirmation bias:
- **Stage 1.5 8-Tile Live-Pipeline Turntable Critic**, **Mandatory Stage 2.2 Dual Visual Pre-Critics** (`Pre-Critic A` + `Pre-Critic B`, **`>= 8.0/10`**), and **Stage 4 Quad Critics** (Visual Director; Gameplay, P2P & Performance; Living World & Interactivity; Architecture & Reuse) are **ALWAYS** brand-new `TypeName: "research"` subagents spawned **directly by `D0`**.
- Critics have zero build history, zero write tools, and never inherit a `D1` Domain Lead's conversation.
- **Stage 2.2 Pre-Critics are mandatory pre-Stage-3 gates (`>= 8.0/10` + hard-passing `metrics.json`), NOT replacements for official Stage 1.5 or Stage 4 Critics.** All `docs/CRITIC_RUBRIC.md` bars remain untouched (`averageScore >= 8.0`, every dimension `>= 7`, `criticalDefects: []`).
- **Stage 5 Serialized Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`) & No-Band-Aid Rule:** Every Critic `requiredFix` is tagged with **one** layer owner: `L0` (Blender/UV/Bake) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim). `L0` defects **MUST** edit Blender `.py` + re-run `--only` / `--asset` **8-tile** turntable — never patched with TS material overrides. Execute rounds bottom-up (`L0 -> L1 -> L2 -> L3`) with automatic `before | after` diff strips.

## 7. Ready-to-Copy Prompt Templates

### 7.1 `D1` Art Direction & Spatial Planner (Stage 1.2, `TypeName: "self"`)

```text
You are **D1: Art Direction & Spatial Planner** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
Follow `docs/RECURSIVE_AGENTS.md` (Loop v5.0, Stage 1.2 & 1.3). Read-only planning role (except generating Concept Keyframes into `docs/features/<NN>-<slug>/refs/`, writing the canonical material slice into `assets/material-palette.json`, and adding the blueprint + CC0 Sourcing Table to the feature spec when requested).

READ FIRST:
- `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg` (global Stylized PBR craft bar)
- `docs/ART_BIBLE.md`, `docs/LIVING_WORLD.md`, `docs/PERFORMANCE_BUDGETS.md`, `web/tests/perf-budgets.json`
- Feature spec: `docs/features/<NN>-<slug>.md`

DELIVERABLE (write into `docs/features/<NN>-<slug>.md` § Visual & Spatial Composition Blueprint, or return compact plan if spec is locked):
1. **Macro Layout, Sightlines & Hero Subject Illumination Check:** Zone/room layout, focal axis, foreground/midground/backdrop layering, negative-space balance, and key light setup (outdoor Golden Hour sun azimuth OR interior key light) verifying the hero subject and playable space receive crisp raking illumination (never buried in shadow).
2. **Vista & Density Closure Plan:** Zero dead-straight road cutoffs, zero bald end-mounds, and zero barren terrain slabs; enclose exterior sightlines with curved/terraced civic & natural ensembles (keeping **100% Zero Fake Buildings** — every building genuinely enterable/interactive) OR seal interiors with real walls, ceilings, and framed windows.
2b. **Canonical Material Palette Slice (`assets/material-palette.json`):** Record dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, and `256 px/m` texel density for every new/updated surface class.
2c. **Stage 1.2 Concept Keyframes & Stage 1.3 CC0 Sourcing Table:** Generate 2–3 style-locked Concept Keyframes via `image-generator` into `docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg` (anchored to `docs/references/`). Run `node assets/scripts/search_cc0_assets.mjs "<query>"` before any Blender `.py` builder and record a **CC0 Sourcing Table** (model, URL, license, target file).
3. **Feature 3-Shot Framing Matrix:** Exact camera targets, hero screen occupancy, horizon/eye line, and `assertInFrame(...)` anchor bounds for **(1) Hero Showcase** (`01-hero-3quarter`), **(2) Dedicated Action / Interaction Close-Up** (`02-closeup-detail` or trailing `02-chase-action`, distinct from Shot 1), and **(3) Spatial Context Overview** (`03-overview`).
4. **Feature Ensemble / Dressing Plan:** Applicable craft elements for this feature archetype (enterable buildings w/ separate tintable walls vs untinted trim & recessed glazing, interior storytelling props, organic foliage variation, character/weapon silhouettes, night/context emissive rhythm, or HUD hierarchy).
5. **Collider-to-GLB & Navigable Clearance Table:** Exact Blood collider dimensions/positions mapped 1:1 to GLB bounds (`minY` ground/pivot contact, doorway/corridor widths, and **`>= 0.45 m` clearance** for whichever actor traverses the space — on-foot player, NPC, or vehicle).
6. **Draw-Call Budget Plan:** Per-preset (`low <= 120`, `medium <= 200`, `high <= 280`) draw-call & material-group allocation (`<= 4-6` material groups per architectural GLB; instanced pools + merged static hardware).

FORBIDDEN_PATHS:
- All code (`sim/`, `web/src/`), assets (`assets/`), `web/tests/perf-budgets.json`, `docs/CRITIC_RUBRIC.md`, `docs/CODEBASE_MAP.json`.

RETURN (<= 25 lines via `send_message`): STATUS, FILES, METRICS (planned draw calls/tris by preset), VERIFY, WIRING_REQUEST, BLOCKERS.
```

### 7.2 `D1` Domain Lead (`TypeName: "self"`)

```text
You are **D1: <Domain Name> Lead** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
Follow `docs/RECURSIVE_AGENTS.md` (Loop v5.0). Max tree depth is 3 (`D0 -> D1 -> D2 -> D3`).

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
- Assets: leaf self-turntable micro-loop (up to 2 refinements), `verify-assets.mjs --asset ...`, `test-verify-assets.mjs`, **8-tile live-pipeline** `verify-turntable.mjs --asset ...`, `read_file` turntable PNGs
- Visual Craft (Stage 2A -> 2B): `verify-resources.mjs`, `test-verify-resources.mjs`, `typecheck && build && lookdev`, inspect triptych + AOV + night + closeup + calibration + `metrics.json`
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
- <narrow command: --only <file.glb> && verify-assets.mjs --asset <file.glb> && verify-turntable.mjs --asset <file.glb> (+ read_file 8 tiles, up to 2 micro-refinements) | blood check && blood test | npm --prefix web run typecheck>

RETURN:
Send a compact handoff (<= 25 lines) via `send_message`: STATUS, FILES, METRICS, VERIFY, WIRING_REQUEST, BLOCKERS. Never paste full file contents.
```

### 7.4 Stage 2.2 Mandatory Pre-Critic A — Composition, Density & Horizon (`TypeName: "research"`)

```text
You are **Stage 2.2 Pre-Critic A: Composition, Framing & Closure** for BloodGame (Loop v5.0 — MANDATORY flat fresh-context gate BEFORE Stage 3 when visual/spatial/HUD output changes).
You have read-only tools and zero build history. Grade strictly against BloodGame's Stylized PBR craft bar (`docs/references/*.jpg`, `docs/ART_BIBLE.md`, and the feature spec — never penalizing a non-car feature for not being a car on a boulevard).
*(PASS requires **`>= 8.0/10`** + hard-passing `metrics.json` + zero structural composition/closure defects.)*

INSPECT (read_file):
- References: `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- Live LookDev & Feature Captures: `web/test-artifacts/lookdev/ref-triptych-compare.png`, `web/test-artifacts/lookdev/aov-contact-sheet.png` (`clay` + `value` + `beauty`), `web/test-artifacts/lookdev/04-night-street.png`, `web/test-artifacts/lookdev/metrics.json` (plus any feature-specific `scenarios/<name>/*.png`)

CHECK:
1. Macro framing, hero subject placement, sightlines, distinct **dedicated Shot 2 action/interaction/chase angle** (never reusing Shot 1), HUD clarity/non-overlap, and negative-space balance.
2. Grounded density & navigable clearance (`>= 0.45 m` for on-foot player, NPC, or vehicle): zero empty slabs/voids, organic prop/asset variation (no copy-paste rows or clone NPCs), flush ground/pivot contact (`minY`).
3. Vista & Density Closure (`metrics.json`): zero dead-straight road cutoffs, zero bald end-mounds, zero barren terrain slabs; curved/terraced civic & natural ensembles (keeping **100% Zero Fake Buildings**) OR sealed interior walls/ceilings/framed windows; check `referenceMetrics` deltas, `dominantColorShare`, `edgeDensity`, **`cameraDistinctness`**, **`zoneHistogram`**, and **`upperBandJumpCount`**.
4. Context/night readability (`04-night-street.png` or feature dark/interior shot): spatial depth, silhouette separation, lighting rhythm without dead voids.

RETURN (<= 25 lines via `send_message`):
- VERDICT: PASS | FIX_FIRST
- SCORE: <0.0-10.0> (PASS requires >= 8.0 AND hard-passing metrics AND zero structural composition/closure defects)
- STRUCTURAL_DEFECTS (list or `none`)
- REQUIRED_FIXES (max 5 bullets, each tagged `[L0|L1|L2|L3]` naming owning lead/file and concrete fix)
- STRONG_POINTS (max 2 bullets)
```

### 7.5 Stage 2.2 Mandatory Pre-Critic B — Materials, Lighting & Hero Craft (`TypeName: "research"`)

```text
You are **Stage 2.2 Pre-Critic B: Materials, Lighting & Hero Craft** for BloodGame (Loop v5.0 — MANDATORY flat fresh-context gate BEFORE Stage 3 when visual/spatial/HUD output changes).
You have read-only tools and zero build history. Grade strictly against BloodGame's Stylized PBR craft bar (`docs/references/*.jpg`, `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, and the feature spec).
*(PASS requires **`>= 8.0/10`** + hard-passing `metrics.json` + zero structural lighting/material defects.)*

INSPECT (read_file):
- References: `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- Live LookDev & Feature Captures: `web/test-artifacts/lookdev/ref-triptych-compare.png`, `web/test-artifacts/lookdev/aov-contact-sheet.png` (`beauty` + `roughness` + `value`), `web/test-artifacts/lookdev/04-night-street.png`, `web/test-artifacts/lookdev/05-closeup-car.png`, `web/test-artifacts/lookdev/06-calibration.png`, `web/test-artifacts/lookdev/metrics.json`

CHECK:
1. Hero subject close-up craft (matched to feature archetype — e.g. vehicle lights/brakes/glass/seams, character face/fabric/hands/rig seams, weapon receiver/sights/grip/metallic wear, interior furniture/fixtures/trim, or prop cavities/joints): crisp PBR contrast (matte vs satin vs glossy/metal), clean seams, grounded contact shadow, zero unintended daylight emissive bloom smudge.
2. Subject illumination & calibration (`metrics.json` `heroLighting`, `calibration`, `06-calibration.png`, `04-night-street.png`): verify **`heroLighting.heroShadowBuried === false`**, **`roughnessAov.stdDev >= 0.12`**, **`zoneHistogram`**, **`cameraDistinctness`**, readable **`clayHero.meanLuminance`**, balanced **`clayHero.warmCoolDelta`**, and well-lit supporting surface (`clayRoad`); chrome horizon reflection, matte 18% gray key/fill separation, cool shadows vs warm key, selective HDR bloom (`DEFAULT_BLOOM_THRESHOLD = 2.10`, floor `>= 1.50`), night emissive glow vs dark glass reflection contrast.
3. Multi-material tint, glazing & ORM hygiene (`aov-contact-sheet.png`): reject whole-building monochromatic `setColorAt` (walls must separate from untinted cream/stone trim/pilasters), reject flat gray daytime windows or solid orange night slabs (require recessed dark reflective/parallax glazing over interior depth), and confirm packed ORM meshes keep scalar `roughness=1.0, metalness=1.0, color='#ffffff'`.
4. Material/exposure metrics & shading artifacts (`metrics.json`): `referenceMetrics` deltas, `colorEntropyBits`, `luminanceContrast`, **`clippedWhiteRatio`**, **`crushedBlackRatio`**, `CSM` peter-panning/acne, cobalt `N8AO` halos, flipped normals, z-fighting, flat leaf-card foliage, or unreadable UI contrast.

RETURN (<= 25 lines via `send_message`):
- VERDICT: PASS | FIX_FIRST
- SCORE: <0.0-10.0> (PASS requires >= 8.0 AND hard-passing metrics AND zero structural lighting/material defects)
- STRUCTURAL_DEFECTS (list or `none`)
- REQUIRED_FIXES (max 5 bullets, each tagged `[L0|L1|L2|L3]` naming owning lead/file and concrete fix — `L0` MUST fix in Blender `.py`!)
- STRONG_POINTS (max 2 bullets)
```
