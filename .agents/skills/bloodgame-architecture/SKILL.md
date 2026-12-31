---
name: bloodgame-architecture
description: Loop v5.1 architecture workflow — Reuse-First Audit (docs/ARCHITECTURE.md + CODEBASE_MAP.json), disjoint vertical slices across Blood/TS/Blender, thin composition roots, Two-Tier ABI parity, and 7-gate verify-architecture.mjs checks.
---

# BloodGame — Architecture & Slice Workflow (Loop v5.1)

## 1. Reuse-First Audit (Do FIRST)
Read `docs/ARCHITECTURE.md` §2 (SSOT Reusable Primitives Catalog) and `docs/CODEBASE_MAP.json` before creating any struct, helper, shader patch, pool, or Blender utility. Reuse existing `sim.core`, `web/src/engine`, and `assets/scripts/lib` symbols; add genuinely missing cross-slice primitives to the shared layer with unit tests instead of duplicating inside a slice.

## 2. Layer, Root & ABI Rules
- **Blood (`sim/`):** `sim.core` keeps `deps: []`, `caps: []`. Slices (`sim/game/slices/<A>/`) import `sim.core` only — never `game/world` or sibling slices.
- **Web (`web/src/`):** `engine/*` never imports `slices/*` or `app/*`. `slices/<A>/*` imports `engine/*` and `slices/world-abi.ts` only — never sibling slices or `app/*`. Zero `@ts-ignore`.
- **Assets (`assets/scripts/`):** `lib/*` never imports `slices/*`. Slices never import sibling slices.
- **Recursive ownership & root lock:** Follow `docs/RECURSIVE_AGENTS.md` (`D0->D3`, disjoint `OWNED_PATHS`, `<= 25`-line handoffs). Composition roots (`world.blood`, `bootstrap.ts`, `build_all_assets.py`) stay locked during fan-out; `D0` wires 1-line hooks once.
- **Two-Tier ABI & sync:** Always update both sides (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`, `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`), sync `wasm_exports.blood` smoke-test array sizes, keep `flags`/`input_bits` `0..3` engine / `4..7` slice, drive dynamic lights/pools from Blood state (no hardcoded static anchors in `environment.ts`), and step transient client particles inside `world.apply_snapshot`.

## 3. Hotspot Limits (`web/tests/arch-budgets.json`) & Commands
Split before hitting caps: `<= 450` SLOC prod (`<= 300` roots, `<= 800` tests), Blood non-test fn `cc <= 30` / `exprs <= 1000`, `0` dead `.ts`/`.py`/`blood` symbols. Never hand-edit `docs/CODEBASE_MAP.json`.
```powershell
npm --prefix web run map          # regenerate docs/CODEBASE_MAP.json
npm --prefix web run verify:arch  # run all 7 architecture/ABI/map gates
npm --prefix web run test:arch    # run negative + positive self-tests
```
