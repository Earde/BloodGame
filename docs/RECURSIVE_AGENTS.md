# BloodGame — Recursive Multi-Agent Tree Protocol (8-Stage Loop v6.1)

> Keep every agent's context sharp and high-signal using a bounded recursive tree (`D0 -> D1 -> D2 -> D3`, **max depth 3; `D4` forbidden**), a **disk-backed Context Bus** (`scripts/context-bus.mjs`), and **multi-layer recursive feedback** (`leaf ↔ domain ↔ stage ↔ critic ↔ meta`). Zero weakened bars: all 5 Critics stay `>= 8.0`, min dim `>= 7`, `criticalDefects: []`. Companions: [ARCHITECTURE.md](ARCHITECTURE.md) · [META_LOOP.md](META_LOOP.md) · [FEATURE_GRAPH.json](FEATURE_GRAPH.json) · [FLOW_RETROSPECTIVE.md](FLOW_RETROSPECTIVE.md) · [CRITIC_RUBRIC.md](CRITIC_RUBRIC.md) · [bloodgame-feature-loop](../.agents/skills/bloodgame-feature-loop/SKILL.md).

## 1. Depth Topology & 8-Stage Applicability Matrix

```mermaid
flowchart TD
    D0["D0 Coordinator (Graph Scheduler, Root Wiring, Map, verify.ps1, Stage 7 Retro)"]
    D0 --> D1X["D1 Recursive Feature Expander (Stage 0)"]
    D0 --> D1P["D1 Art Direction & Sourcing Planner (Stage 1)"]
    D0 --> D1A["D1 Asset Domain Leads -> D2/D3 leaves (Stage 2)"]
    D0 --> D1S["D1 Sim/P2P Lead -> D2/D3 leaves (Stage 3A)"]
    D0 --> D1V["D1 Lighting Lock (3A) -> Parallel Craft Leads (3B)"]
    D0 --> D1T["D1 Scenario & P2P Lead (Stage 3B)"]
    D0 -.-> C2["Turntable Critic (research, flat, Stage 2)"]
    D0 -.-> C3["Unified LookDev Pre-Critic (research, flat, Stage 3)"]
    D0 -.-> C5["5-Critic Panel (research, flat, Stage 5)"]
```

| Archetype | Stage 1 Spec/Refs/Scout | Stage 2 Assets | Stage 3A Sim/Light Lock | Stage 3B Visual Domains (applicable subset) | Stages 4 / 5 / 6 |
| --- | :---: | :---: | :---: | :--- | :---: |
| **`vehicle` / `character-npc` / `weapon-combat`** | Always | If `.glb` | Always | Hero Subject, Atmosphere/Props, VFX/HUD | Always |
| **`architecture-interior`** | Always | If `.glb` | Always | Env/Interior, Interactive Arch/Props, Atmosphere | Always |
| **`world-prop-env`** | Always | If `.glb` | Always | Atmosphere, Env/World, Interactive Props, VFX | Always |
| **`gameplay-system-ui-audio`** | Spec (+ refs if UI) | N/A if no `.glb` | Always | VFX/HUD/Audio (skip unaffected 3D leads) | Always |

| Level | Type | Responsibilities | Must NOT Do |
| --- | --- | --- | --- |
| **`D0` Coordinator** | Main | `feature-graph.mjs` scheduling, Reuse Audit, manifest fetch, 1-line root wiring, `map`, `verify.ps1`, spawning `D1` Leads & **flat** Critics, Stage 7 Meta-Retrospective. | Author large multi-file slices; skip stages; self-grade; weaken budgets; advance without `retrospectiveApplied: true`. |
| **`D1` Recursive Feature Expander** | `self` | Stage 0: Decompose `unexpanded` epics/features into deep atomic slices in `docs/FEATURE_GRAPH.json` and **spawn missing prerequisite subtrees** (zero stub dependencies). | Write game code, skip prerequisite decomposition, or create DAG cycles. |
| **`D1` Art Direction & Sourcing Planner** | `self` | Stage 1: Concept Keyframes (`refs/`), `assets/material-palette.json` slice, Vista Closure, Hero Illumination, Collider-to-GLB table (`>= 0.45 m`), draw plan, and `search_cc0_assets.mjs` CC0 Sourcing Table. | Write game code, `.py` builders, roots, or budget JSONs. |
| **`D1` Asset Domain Lead** | `self` | Stage 2: One domain; fans out 1 leaf per `.glb` using [ARCHITECTURE.md](ARCHITECTURE.md) §2 helpers, checks `<= 4–6` mat groups/building, verifies leaf self-turntable micro-loops + `verify-assets` (hard ARM occlusion) + 8-tile `verify-turntable`. | Edit roots, sibling domains, or absorb multiple leaf `.glb`s. |
| **`D1` Sim / P2P Lead** | `self` | Stage 3A: Blood slice, Tier 2 ABI (+ `BASE_TELEMETRY_FLOATS` / `wasm_exports.blood` arrays), `apply_snapshot` particle decay, `net.ts`, `audio.ts`, `*_tests.blood`. | Edit Stage 3B visual slices or roots concurrently. |
| **`D1` Visual Craft Leads** | `self` | **3A:** Atmosphere/Lighting/Grade locks calibration + clay + `heroShadowBuried: false` + distinct cameras. **3B:** Parallel craft leads (Materials, Env, Arch/Props, Hero, Water/VFX/HUD) against **frozen** lighting/exposure/LUT. | Alter frozen lighting/exposure/LUT in 3B; touch siblings/roots/ABI. |
| **`D1` Scenario & P2P Lead** | `self` | Stage 3B (BEFORE Pre-Critic): Scenarios (`assertDeltaGreater`, 8-corner `assertBoxInFrame`, 6-frame filmstrip w/ `48px` footer) & 2-phase `verify-p2p.mjs`, plus mandatory `read_file` self-inspection of every captured PNG. | Edit production code or relax assertions. |
| **`D2` / `D3` Leaves** | `self` | Multi-file group (`D2`) or 1 asset / 1–2 files `<= 250` SLOC (`D3`). `D3` never spawns children. | Touch roots or paths outside `OWNED_PATHS`. |
| **Flat Critics** | `research` | Stage 2 Turntable Critic, Stage 3 Unified LookDev Pre-Critic (`>= 8.0`), Stage 5 **5-Critic Panel** — always flat under `D0`. | Edit files or nest under a `D1` Lead. |

## 2. Never-Fill-Context Rule & Disk-Backed Context Bus (Loop v6.1)
Spawn isolated children (max depth 3) whenever owning **`> 1` independent asset**, **`> 2` files**, **`> ~180` SLOC**, or **`> 1` distinct concern**, OR whenever an agent returns **`status: "NEEDS_SPLIT"`**. Never pass raw 50 KB repo maps or chat history into child prompts.

- **Ephemeral Run Workspace (`.bloodgame/runs/<nodeId>/`, gitignored):** Managed by `scripts/context-bus.mjs` (validated by `web/tests/test-context-bus.mjs`):
  - `state.json`: stage, completed/active tasks, `wiringQueue`, `spawnQueue`, `tokenTotals`, `polishRound`.
  - `contract.json`: frozen SSOT feature contract (`node`, `specSummary`, `paletteSlice`, `abiOffsets`, `colliderTable`, `budgets`).
  - `handoffs/<taskId>.json`: structured decisions, metrics, wiring/spawn requests, `resolvedFeedbackIds`, and emitted `feedback[]`.
  - `feedback-bus.jsonl`: append-only multi-layer feedback ledger (`emit` & `resolve` events).
  - `packs/<taskId>.json`: compiled minimal **Context Pack (`<= 12 KB`)** containing ONLY `contract`, parent/sibling/child decision summaries, **unresolved** feedback packets matching the agent's layer/task/paths, and a filtered slice of `docs/CODEBASE_MAP.json`.
- **Programmatic Orchestrator (`scripts/workflows/bloodgame_recursive.py`):** Runs inside `run_workflow` to execute deterministic CLI gates (e.g., `verify.ps1`, `context-bus.mjs`) at **zero LLM token cost**, enforce `with_budget` per layer (`leaf: 1.2M / 300s`, `domain: 3M / 600s`, `stage: 6M / 900s`), auto-split `NEEDS_SPLIT` responses into disjoint `parallel(...)` waves (serializing overlapping paths), and spawn a fresh **Domain Synthesizer** after every child wave.

## 3. Multi-Layer Recursive Feedback Routing (`leaf ↔ domain ↔ stage ↔ critic ↔ meta`)

```mermaid
flowchart LR
    L["leaf (D2/D3)"] -->|reuse gaps, local limits, tips| D["domain (D1)"]
    L -->|missing prereqs, blockers| S["stage (D0)"]
    L -->|process / helper gaps| M["meta (Stage 7)"]
    D -->|split / retry / ownership conflicts| L
    D -->|coherence & wiring| S
    D -->|systemic lessons| M
    C["critic (Stage 2/3/5)"] -->|L0-L3 defects| L
    C -->|rubric / gate gaps| M
    S -->|verify.ps1 & ABI gates| D
    M -->|patched gates/skills| S
```

| Feedback Flow | Mechanism | Guarantees |
| --- | --- | --- |
| **Upward** (`leaf -> domain -> stage -> meta`) | `handoff` auto-emits every `feedback[]` packet to `feedback-bus.jsonl` | Local discoveries never vanish in collapsed summaries |
| **Lateral** (`leaf <-> sibling leaf`) | `compileContextPack` injects `recentSiblingDecisions` + file-overlapping unresolved packets | Parallel leaves stay coherent without reading each other's files |
| **Downward** (`critic/stage/domain -> leaf`) | Fresh replacement leaf receives ONLY its unresolved `L0..L3` / `blocker` feedback + contract slice | Zero stale-turn bloat during retries or polish rounds |
| **Cross-Round** (`all layers -> meta -> Stage 7`) | Stage 7 reads `query-feedback --layer meta` before updating `FLOW_RETROSPECTIVE.md` | Every round concretely upgrades the pipeline itself |
## 3.1 Disjoint Ownership, Root Lock & Compact Handoff (`<= 25` Lines)
- Every child brief specifies non-overlapping `OWNED_PATHS` and `FORBIDDEN_PATHS` (checked by `checkDisjointOwnership` in `scripts/context-bus.mjs`).
- **Locked during fan-out** (`D0` wires once after leaves return): `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`, `docs/CODEBASE_MAP.json` (never hand-edit).
- **ABI lock:** One designated Sim Lead updates both sides of Tier 1/2 ABI 1:1.
- **Handoff format** (never paste full files/logs):
```text
ROLE: <D1/D2/D3 Name> | STATUS: PASS | BLOCKED
FILES: <path> (new|edited, <N> SLOC)
METRICS: <tris / bytes / mats / draws / allocs / fn cc>
VERIFY: `<cmd>` -> PASS|FAIL (<concise result>)
WIRING_REQUEST: <1-line root hook or None>
BLOCKERS: <exact blocker or None>
```

## 4. Local Gates Before Bubble-Up
| Level | Required Local Verification |
| --- | --- |
| **`D3`/`D2` Asset Leaf** | `--only <file.glb>`, `verify-assets --asset <file.glb>` (hard ARM occlusion), 8-tile `verify-turntable --asset <file.glb>` + `read_file` inspect (up to 2 self-refinements) |
| **`D3`/`D2` Blood / TS Leaf** | `blood check && blood test` (0-alloc hot paths) · `npm --prefix web run typecheck` (+ `verify-resources` & self-test if shader/asset touched) |
| **`D1` Asset Domain Lead** | `verify-assets --asset <list>`, `test-verify-assets`, `build`, 8-tile `verify-turntable --asset <list>` (incl. L0 signage glyph check) + `read_file` |
| **`D1` Visual Craft Leads** | `verify-resources` + self-test, `typecheck && build && lookdev` (`lowTwoCar`, `mediumTwoCar`, `assertBoxInFrame`), inspect triptych/AOV/night/closeup/calibration/`metrics.json` |
| **`D1` Sim / Arch / Scenario** | `blood check/lint/dead/test`, `verify:arch` · `assertDeltaGreater`, `assertBoxInFrame`, 2-phase P2P, `0` errors, **`read_file` every captured scenario PNG** (zero head/body occlusion, zero clipped signage, zero unrelated prompts during closeup shots) |
| **`D0` Coordinator** | Root wiring, `map`, 14-step `verify.ps1`, flat Critics (Stages 2/3/5), Stage 6 serialized `L0->L3` polish |

*(Passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so parallel runs never collide.)*

## 5. Flat Critics & Stage 6 Bottom-Up Polish (`L0 -> L1 -> L2 -> L3`)
All Critics (`Turntable`, `LookDev Pre-Critic`, `Quad Critics`) run flat under `D0` with zero build history. Every `requiredFix` carries **one** tag: `L0` (Blender/UV/Bake — **No-Band-Aid Rule:** edit `.py` + re-run `--only`/`--asset` 8-tile turntable) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim). Generate `before | after` diff strips per layer pass.

## 6. Prompt Templates

### 6.1 `D1` Art Direction & Sourcing Planner (Stage 1, `TypeName: "self"`)
```text
You are D1: Art Direction & Sourcing Planner for BloodGame (`docs/RECURSIVE_AGENTS.md`).
READ: docs/references/ref-01..03.jpg, docs/ART_BIBLE.md, docs/LIVING_WORLD.md, docs/PERFORMANCE_BUDGETS.md, docs/features/<NN>-<slug>.md.
DELIVERABLE (update spec §3 + refs/ + palette slice only):
1. Generate 2-3 style-locked Concept Keyframes via image-generator -> docs/features/<NN>-<slug>/refs/{ref-hero,ref-detail,ref-overview}.jpg.
2. Add canonical material slice to assets/material-palette.json (dielectric sRGB [38,230], roughness bands, bevels, 256 px/m).
3. Run `node assets/scripts/search_cc0_assets.mjs "<query>"` before any Blender .py and write the CC0 Sourcing Table.
4. Lock Hero Illumination (heroShadowBuried: false), Vista Closure (100% Zero Fake Buildings), 3-Shot Framing Matrix (distinct Shot 2, assertBoxInFrame), Collider-to-GLB table (>= 0.45 m clearance), and draw-call budget plan (<= 4-6 mats/building).
FORBIDDEN: sim/, web/src/, assets/scripts/, budget JSONs, CRITIC_RUBRIC.md, CODEBASE_MAP.json.
RETURN <= 25 lines per §3 handoff format.
```

### 6.2 `D1` Domain Lead (`TypeName: "self"`)
```text
You are D1: <Domain> Lead for BloodGame (`docs/RECURSIVE_AGENTS.md`, max depth 3).
OBJECTIVE: <1-3 sentences>.
OWNED_PATHS: <disjoint paths>.
FORBIDDEN_PATHS: composition roots (world.blood, bootstrap.ts, build_all_assets.py), docs/CODEBASE_MAP.json, docs/CRITIC_RUBRIC.md, budget JSONs, everything outside OWNED_PATHS.
FAN-OUT: If owning >= 2 independent assets, >= 2 slices/files, or > ~200 SLOC, spawn parallel `self` children (D2/D3) with disjoint paths.
LOCAL GATE: Run your row from §4 before returning <= 25 lines per §3 handoff format.
```

### 6.3 `D2` / `D3` Micro-Specialist (`TypeName: "self"`)
```text
You are D3: <Single Asset / File> Micro-Specialist (leaf — do NOT spawn subagents).
OBJECTIVE: <deliverable reusing docs/ARCHITECTURE.md §2>.
OWNED_PATHS: <1 asset or 1-2 files, <= 250 SLOC each>. FORBIDDEN: everything else.
LOCAL GATE: Run your row from §4 (incl. 8-tile self-turntable + up to 2 refinements for assets).
RETURN <= 25 lines per §3 handoff format.
```

### 6.4 Stage 3 Unified LookDev Pre-Critic (`TypeName: "research"`, flat from `D0`)
```text
You are the Stage 3 Unified LookDev Pre-Critic for BloodGame (flat fresh-context full-evidence gate BEFORE Stage 4 verify.ps1). Read-only, zero build history. Grade strictly against Tier 1 (docs/references/ref-01..03.jpg), Tier 2 (docs/features/<NN>-<slug>/refs/*.jpg), docs/ART_BIBLE.md, docs/SHADER_COOKBOOK.md, and the feature spec (never penalize non-street features for not being a car on a boulevard).
INSPECT (read_file): lookdev/{ref-triptych-compare,aov-contact-sheet,04-night-street,05-closeup-car,06-calibration}.png + metrics.json AND ALL scenario PNGs (00-core-sandbox/04-filmstrip.png + <NN>-<slug>/*.png).
AUDIT:
1. Composition, Framing & Closure: distinct Shot 2, 8-corner assertBoxInFrame clearance, zero foreground head/body occlusion, zero clipped hero signage, zero unrelated prompts on closeup shots, HUD non-overlap, >= 0.45 m clearance, flush minY, concrete apron/sidewalk ground transitions, Vista & Density Closure (zero dead cutoffs/bald mounds/fake buildings), upperBandJumpCount, dominantColorShare.
2. Materials, Lighting & Hero Craft: heroShadowBuried===false, roughnessAov.stdDev>=0.12, zoneHistogram, cameraDistinctness, calibration spheres, clippedWhite/crushedBlack, warm-key/cool-fill, selective AgX bloom >= 2.10 (true saturated emissives), zero cel-outline dark plinth/AO creases, zero circular/donut smoke stamps, tintable walls vs untinted trim, recessed dark reflective/parallax glazing, packed ORM scalar guards, L0 signage legibility, zero acne/halos/flat foliage.
RETURN <= 25 lines: VERDICT (PASS|FIX_FIRST — PASS requires >= 8.0/10 AND hard-passing metrics.json AND zero structural defects), SCORE, STRUCTURAL_DEFECTS, REQUIRED_FIXES (max 6, each tagged [L0|L1|L2|L3] + owning file), STRONG_POINTS (max 2).
```
