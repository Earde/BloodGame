# BloodGame — Recursive Multi-Agent Tree Protocol (Loop v3.2)

> **Goal:** Keep every agent's context window sharp, focused, and high-signal. Instead of stuffing multiple assets, slices, or subsystems into one context, Loop v3.2 decomposes work into a bounded recursive tree (`D0 -> D1 -> D2 -> D3`) with strict disjoint file ownership, local verification gates before bubble-up, compact handoffs, and flat fresh-context Critics.

Companion contracts: [ARCHITECTURE.md](ARCHITECTURE.md), [CODEBASE_MAP.json](CODEBASE_MAP.json), [CRITIC_RUBRIC.md](CRITIC_RUBRIC.md), and [../.agents/skills/bloodgame-feature-loop/SKILL.md](../.agents/skills/bloodgame-feature-loop/SKILL.md).

## 1. Depth Topology (Max Depth = 3)

Hard cap: **no agent at `D3` may spawn children (`D4` is forbidden).** If work feels too large at `D3`, report the split back to `D2`/`D1` so ownership is repartitioned cleanly.

```mermaid
flowchart TD
    D0["D0 Coordinator (Spec, Root Wiring, Map, verify.ps1)"]
    D0 --> D1A["D1 Asset Domain Leads (self)"]
    D0 --> D1B["D1 Sim / P2P Lead (self)"]
    D0 --> D1C["D1 Render / LookDev Leads (self)"]
    D0 --> D1D["D1 Verification Lead (self)"]
    D0 -.-> C1["Stage 1.5 Turntable Critic (research, flat)"]
    D0 -.-> C4["Stage 4 Quad Critics x4 (research, flat)"]
    D1A --> D2A["D2 Slice / Group Leads (self)"]
    D1B --> D2B["D2 Slice / Group Leads (self)"]
    D1C --> D2C["D2 Slice / Group Leads (self)"]
    D2A --> D3A["D3 Micro-Specialists (self, 1 asset / 1-2 files)"]
    D2B --> D3B["D3 Micro-Specialists (self, 1-2 files <= 250 SLOC)"]
    D2C --> D3C["D3 Micro-Specialists (self, 1-2 files <= 250 SLOC)"]
    D1A -.-> PC["Optional Domain Visual Pre-Critic (research)"]
    D1C -.-> PC
```

| Level | Agent Type | Responsibilities | Must NOT Do |
| --- | --- | --- | --- |
| **`D0` Coordinator** | Main session | Spec + Reuse-First Audit (`docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json`), `assets/manifest.json` & fetch, 1-line composition-root wiring, `npm --prefix web run map`, `pwsh -File verify.ps1`, spawning `D1` Domain Leads and flat `D1` Fresh-Context Critics. | Author large multi-file slices directly; skip Critics; self-grade. |
| **`D1` Domain Leads** | `TypeName: "self"` | Own exactly one domain: e.g. Architecture Asset Lead, Street Furniture Asset Lead, Coastal Nature Asset Lead, Blood Sim & P2P Lead, Environment & Lighting Lead, Interactive Props & Cafe Render Lead, VFX/HUD/LookDev Lead, Scenario & P2P Verification Lead, or Stage 5 Polish Domain Leads. Partition work to `D2`/`D3`, integrate domain exports, run domain checks, optionally run a fast Domain Visual Pre-Critic. | Edit global composition roots concurrently; edit sibling domains; absorb multiple independent leaf assets into one context. |
| **`D2` Slice / Group Leads** | `TypeName: "self"` | Coordinate a multi-file slice or related asset group inside a `D1` domain (e.g., all palm variants, or a Blood slice + its unit tests). Spawn `D3` leaves when the fan-out trigger fires. | Edit files outside parent-assigned `OWNED_PATHS`. |
| **`D3` Micro-Specialists** | `TypeName: "self"` | Implement **1 asset** or **1–2 tightly scoped files** (`<= 250` SLOC each). Run narrow local checks and return a compact handoff. | Spawn further subagents; touch composition roots or unrelated slices. |
| **Fresh-Context Critics** | `TypeName: "research"` | Stage 1.5 Turntable Critic and Stage 4 Quad Critics, spawned **flat from `D0`** with zero build history. Optional Domain Visual Pre-Critics may run before Stage 3. | Edit code; run under a `D1` Lead as the official Stage 1.5 or Stage 4 gate. |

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
2. **Key metrics** (SLOC per file, tris / bytes / draw calls / VRAM as applicable)
3. **Local verification** (exact command run + pass/fail + key numbers)
4. **Blockers / follow-ups** (exact error or 1-line wiring request for parent; `None` if clean)

```text
ROLE: <D2/D3 Role Name>
STATUS: PASS | BLOCKED
FILES:
- <path> (new|edited, <N> SLOC)
METRICS: <tris / bytes / draw calls / allocs / fn cc if relevant>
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
| **`D3` / `D2` Asset Leaf** | Blender `--only <file.glb>` (exit `0`), `node web/tests/verify-assets.mjs --asset <file.glb>` |
| **`D3` / `D2` Blood Leaf** | `blood check` + `blood test` in `sim/` (and confirm `@budget(max_heap_allocs: 0)` on hot paths) |
| **`D3` / `D2` Web TS Leaf** | `npm --prefix web run typecheck` (plus `node web/tests/verify-resources.mjs` if touching shaders/textures/assets) |
| **`D1` Asset Domain Lead** | `node web/tests/verify-assets.mjs --asset <list>`, `npm --prefix web run build`, `node web/tests/verify-turntable.mjs --asset <list>`, visual inspect of turntable PNGs via `read_file` |
| **`D1` Render / LookDev Lead** | `node web/tests/verify-resources.mjs`, `npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev`, inspect `aov-contact-sheet.png` + `05-calibration.png` + `metrics.json` |
| **`D1` Sim / Arch Lead** | `blood check`, `blood lint`, `blood lint --dead --entry=sim.root sim`, `blood test`, `npm --prefix web run verify:arch` |
| **Optional Domain Visual Pre-Critic** | Spawn a fast `research` subagent inside Stage 1.5 or Stage 2 to inspect **only** the domain's turntable or LookDev PNGs side-by-side with `docs/references/` and catch glaring defects before Stage 3. |
| **`D0` Coordinator** | Integrator root wiring, `npm --prefix web run map`, full 14-step `pwsh -File verify.ps1`, flat Stage 1.5 & Stage 4 Critics |

*(Note: passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so parallel domain runs never corrupt the full manifest summary.)*

## 6. Fresh-Context Critics Stay Flat

To preserve impartiality and zero confirmation bias:
- **Stage 1.5 Turntable Critic** and **Stage 4 Quad Critics** (Visual Director; Gameplay, P2P & Performance; Living World & Interactivity; Architecture & Reuse) are **ALWAYS** brand-new `TypeName: "research"` subagents spawned **directly by `D0`**.
- Critics have zero build history, zero write tools, and never inherit a `D1` Domain Lead's conversation.
- Optional **Domain Visual Pre-Critics** accelerate iteration inside a domain, but they **never** replace the official flat Stage 1.5 or Stage 4 Critics.

## 7. Ready-to-Copy Prompt Templates

### 7.1 `D1` Domain Lead (`TypeName: "self"`)

```text
You are **D1: <Domain Name> Lead** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
Follow `docs/RECURSIVE_AGENTS.md` (Loop v3.2). Max tree depth is 3 (`D0 -> D1 -> D2 -> D3`).

OBJECTIVE:
<1-3 sentences describing the domain deliverable and target visual/sim bar.>

OWNED_PATHS (ONLY edit/create inside these; partition disjoint subsets to children):
- <path or glob 1>
- <path or glob 2>

FORBIDDEN_PATHS:
- Composition roots: `sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`
- `docs/CODEBASE_MAP.json` (regenerated by D0 only)
- Everything outside OWNED_PATHS

RECURSION RULE (Never-Fill-Context):
If your domain spans >= 2 independent assets, >= 2 independent slices/files, or > ~200 SLOC across distinct concerns, spawn parallel `TypeName: "self"` child subagents (`D2`/`D3`) with strictly disjoint OWNED_PATHS/FORBIDDEN_PATHS and wait for their compact handoffs. Do NOT do all leaf work in this context.

LOCAL DOMAIN GATE BEFORE RETURNING:
- <e.g., verify-assets.mjs --asset ..., verify-turntable.mjs --asset ..., read_file PNGs>
- <or blood check/lint/test / verify-resources.mjs / npm --prefix web run lookdev>
- Optional: spawn a fast `TypeName: "research"` Domain Visual Pre-Critic to catch glaring visual issues before Stage 3.

RETURN:
Send a compact handoff (<= 25 lines) via `send_message`: STATUS, FILES, METRICS, VERIFY, WIRING_REQUEST, BLOCKERS.
```

### 7.2 `D2` / `D3` Micro-Specialist (`TypeName: "self"`)

```text
You are **D3: <Single Asset / File> Micro-Specialist** for BloodGame (`c:\Users\EardeBearda\source\repos\BloodGame`).
You are a leaf specialist (max depth = 3: do NOT spawn subagents).

OBJECTIVE:
<Exact single asset or 1-2 file deliverable, reusing existing primitives from docs/ARCHITECTURE.md §2.>

OWNED_PATHS (ONLY edit/create these):
- <exact file 1>
- <optional exact sibling file 2, <= 250 SLOC each>

FORBIDDEN_PATHS:
- Everything else (including composition roots, ABI files unless explicitly listed, `docs/CODEBASE_MAP.json`).

READ FIRST:
- <relevant contract, e.g. docs/ART_BIBLE.md / docs/SHADER_COOKBOOK.md / docs/ARCHITECTURE.md §2>

LOCAL VERIFICATION BEFORE RETURNING:
- <narrow command: --only <file.glb> && verify-assets.mjs --asset <file.glb> | blood check && blood test | npm --prefix web run typecheck>

RETURN:
Send a compact handoff (<= 25 lines) via `send_message`: STATUS, FILES, METRICS, VERIFY, WIRING_REQUEST, BLOCKERS. Never paste full file contents.
```

### 7.3 Domain Visual Pre-Critic (`TypeName: "research"`)

```text
You are a fresh-context **Domain Visual Pre-Critic** for BloodGame (fast pre-Stage-3 check — NOT the official Stage 1.5 or Stage 4 Critic).
You have read-only tools. Grade strictly side-by-side against `docs/references/*.jpg` and `docs/ART_BIBLE.md`.

INSPECT:
- References: `docs/references/ref-01-hero-3quarter.jpg`, `docs/references/ref-02-chase-action.jpg`, `docs/references/ref-03-street-overview.jpg`
- Domain renders: <exact turntable or LookDev PNG paths>

CHECK:
1. Silhouette, ground contact (`minY = 0`), scale, and visual craft.
2. Material contrast (matte sRGB 50-200 vs clearcoat/alloy), normal sanity, alpha/foliage volume.
3. Lighting/shadow grounding, obvious artifacts, z-fighting, or floating/clipping parts.

RETURN (<= 25 lines via `send_message`):
- VERDICT: PASS | FIX_FIRST
- TOP_DEFECTS (max 5 bullet points, each naming exact asset/file and concrete fix)
- STRONG_POINTS (max 2 bullets)
```
