# BloodGame — Loop v6.0 Self-Evolving Meta-Loop Protocol

> **Goal:** Turn a single high-level goal (or unattended automation tick) into a fully decomposed, recursively completed, strictly reviewed, **self-improving** open-world game factory. Zero human micromanagement, zero shallow stubs, zero self-grading.

## 1. The 8-Stage Cycle (Stage 0 -> Stage 7)

```mermaid
flowchart LR
    S0["Stage 0: DAG Scheduler & Recursive Expander"] --> S1["Stage 1: Spec, Keyframes & CC0 Scout"]
    S1 --> S2["Stage 2: Blender Assets & 8-Tile Turntable"]
    S2 --> S3["Stage 3: 3A Lock -> 3B Build + 8-Frame Motion/VFX"]
    S3 --> S4["Stage 4: 14-Step verify.ps1 + Graph Gate"]
    S4 --> S5["Stage 5: Flat 5-Critic Panel (>= 8.0 All)"]
    S5 -->|Any FAIL| S6["Stage 6: Bottom-Up L0->L3 Polish"]
    S6 --> S4
    S5 -->|All 5 PASS| S7["Stage 7: Mandatory Meta-Retrospective & Flow Patch"]
    S7 --> NEXT["Commit, Push & Next Round"]
```

| Stage | Purpose | Machine Gate |
| --- | --- | --- |
| **Stage 0** | Read `docs/FEATURE_GRAPH.json` via `node scripts/feature-graph.mjs next`. Decompose epics/features into deep atomic slices AND **recursively spawn missing prerequisites**. | `node scripts/feature-graph.mjs validate` (zero cycles, valid DAG) |
| **Stage 1** | Spec (`docs/features/<NN>-<slug>.md`), Concept Keyframes (`refs/`), `material-palette.json` slice, `search_cc0_assets.mjs` sourcing table. | Complete spec + CC0 sourcing table |
| **Stage 2** | CC0 fetch -> Blender 5.3 leaves (`--only`, `verify-assets --asset`, 8-tile `verify-turntable --asset`) -> flat `Turntable Critic >= 8.0`. | Hard ARM occlusion, `<= 8 MB`/GLB, `>= 8.0` |
| **Stage 3** | `3A` Blood Sim + Lighting/Calibration lock -> `3B` parallel craft + distance `LOD1` -> Scenario & 2-phase P2P + **8-frame motion/VFX filmstrip** -> flat `Pre-Critic >= 8.0`. | `lookdev/metrics.json` `ok: true`, `medium`/`high` budgets |
| **Stage 4** | Full 14-step `pwsh -File verify.ps1` (incl. `feature-graph` validation, Light Caps `4/6`, Prompt Parity, LOD1 Share, Blood WASM `< 512 KiB`). | Exit code `0` |
| **Stage 5** | **5 flat fresh-context `research` Critics** ([CRITIC_RUBRIC.md](CRITIC_RUBRIC.md)): Visual Realism, Animation/VFX/Feel, Gameplay/P2P/Perf, Living World/Completeness, Architecture/Reuse. | ALL 5 `averageScore >= 8.0`, min dim `>= 7`, `criticalDefects: []` |
| **Stage 6** | Serialized bottom-up polish (`L0 -> L1 -> L2 -> L3`, max 3 rounds) with `before \| after` diff strips. Escalate after 3 failed rounds. | Re-run Stage 4 + 5 fresh Critics |
| **Stage 7** | **Mandatory Meta-Retrospective:** Append lessons to [FLOW_RETROSPECTIVE.md](FLOW_RETROSPECTIVE.md), patch the weakest skill/rubric/gate/script, set `retrospectiveApplied: true`. | `validateGraph` blocks advancing without `retrospectiveApplied: true` |

## 2. Recursive Feature-Explosion & Missing-Prerequisite Rule
Whenever a user request or Stage 0 expansion mentions a system, actor, vehicle, prop, weapon, or mechanic:
1. **Audit what already exists** in `docs/CODEBASE_MAP.json` and `docs/FEATURE_GRAPH.json`.
2. **Spawn missing prerequisites first:** Example — *"Make a character who can shoot, enter cars, and crack doors"*, and **no car exists yet**:
   - Do **NOT** stub a box or skip it.
   - Spawn a **`D1 Vehicle Feature Architect`** subagent that creates a full `vehicle` subtree in `docs/FEATURE_GRAPH.json` (`lights & signals`, `hinged doors/hood/trunk`, `suspension/drift physics`, `4-tier progressive damage & repair`, `enter/exit/steering`, `engine/horn/radio audio`, `CC0 asset + LOD1`).
   - Recursively expand each child until every leaf is a deep, verifiable `atomic-slice`.
3. **Wire strict `dependsOn` edges:** The character's `enter-car` slice depends on the vehicle's `boarding-and-doors` slice; `feature-graph.mjs validate` guarantees zero cycles and executes leaves in topological priority order.
4. **No-Limits Open World Principle:** Never reject an ambitious feature because "GTA doesn't allow that." If it's fun, interactive, and fits the 60 FPS + P2P cell-sharding architecture, decompose and build it.

## 3. Running Unattended Autonomous Loops
Any automation (`/goal`, `/schedule`, `/swarm`, or a fresh agent session) drives the factory with **one deterministic command**:
```powershell
node scripts/feature-graph.mjs prompt
```
The scheduler enforces strict priority order:
1. `RESUME` — finish any node in `in_build`, `in_review`, or `polishing`.
2. `RETROSPECTIVE` — run Stage 7 before ANY new feature may start.
3. `BUILD` — execute the highest-priority `ready` `atomic-slice` whose `dependsOn` are all `approved`.
4. `EXPAND` — run Stage 0 Recursive Feature Expander on the highest-priority `unexpanded` epic/feature.
5. `DISCOVER` — when all nodes are `approved`, invent the next highest-impact no-limits open-world epic.

## 4. Stage 7 Meta-Loop Self-Improvement Checklist
Every single approved node **must** end with:
1. Which dimension scored lowest across the 5 Critics (or required Stage 6 polish rounds)?
2. Why did the pipeline let that defect reach Stage 5 instead of catching it earlier?
3. What **concrete artifact** was improved in this round (a rubric check, a `verify-*.mjs` gate, a Blender lib helper, a shader utility, a scenario test, or a `SKILL.md` rule)?
4. Append the structured entry to `docs/FLOW_RETROSPECTIVE.md`.
5. Set `retrospectiveApplied: true` + final 5-Critic scores on the node in `docs/FEATURE_GRAPH.json`, run `node scripts/feature-graph.mjs validate`, commit, and push.

## 5. Context Isolation, Context Bus & Multi-Layer Feedback (Loop v6.1)
To prevent context overflow across deep recursive runs without losing any decisions or defects:
- Persist active run state on disk in `.bloodgame/runs/<nodeId>/` via `scripts/context-bus.mjs` (`state.json`, `contract.json`, `handoffs/*.json`, `packs/*.json`, `feedback-bus.jsonl`).
- Orchestrate multi-layer execution via `scripts/workflows/bloodgame_recursive.py` inside `run_workflow`: every isolated agent gets a compiled Context Pack **`<= 12 KB`** (never raw 50 KB repo dumps), emits `NEEDS_SPLIT` when exceeding leaf scope (`> 1` asset, `> 2` files, `> 180` SLOC), and runs deterministic CLI gates (`verify.ps1`, `context-bus.mjs`) at zero LLM token cost.
- Route structured feedback across `leaf`, `domain`, `stage`, `critic`, and `meta`. Stage 7 reads `node scripts/context-bus.mjs query-feedback <nodeId> --layer meta` so discoveries from deep leaves directly drive the next flow improvement.
