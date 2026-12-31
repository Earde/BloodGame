---
name: bloodgame-architecture
description: Operational architecture workflow for BloodGame (Loop v5.1): Reuse-First Audit via docs/ARCHITECTURE.md + docs/CODEBASE_MAP.json, recursive disjoint vertical slices across Blood/TS/Blender (incl. BASE_TELEMETRY_FLOATS, shared Py helpers, and assets/material-palette.json), keeping composition roots thin, regenerating CODEBASE_MAP.json, running the 7-gate verify-architecture.mjs check, and splitting hotspots before hitting SLOC/CC limits.
---

# BloodGame — Architecture & Slice Workflow (Loop v5.1)

Use this skill whenever designing, adding, refactoring, or reviewing modules in BloodGame.

## 1. Reuse-First Audit (Do This FIRST)
Before writing any new struct, helper, shader patch, pool, or Blender utility:
1. Read `docs/ARCHITECTURE.md` §2 (Reusable Primitives Catalog).
2. Read `docs/CODEBASE_MAP.json` (structural map of every public Blood symbol, TS export, Python script, ownership tag, and ABI constant).
3. Reuse existing primitives instead of re-implementing:
   - Blood: `sim.core.{math, clock, collision, destructible, interactable, identity, cursor, abi}`.
   - Web TS: `web/src/engine/{pool, materials, surface-patches, atmosphere, water, decals, local-lights, aov-modes, shader-utils, renderer-core, sky, vfx-atlas, net, audio-synth, slice, wasm, canvas-stats, abi}` (`BASE_TELEMETRY_FLOATS`, domain-warped organic `water.ts`).
   - Assets & Blender Python: `assets/material-palette.json`, `assets/scripts/lib/{blender_utils, pbr_materials, texture_utils}.py` (`make_beveled_box`, `make_bmesh_beveled_box`, `rounded_rect_pts`, `apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `wire_gltf_occlusion`, `encode_rgba_png`, `pack_rgba_png`, `load_image_np`).
4. If a genuinely missing cross-slice primitive is needed, add it to the shared layer (`sim/core/`, `web/src/engine/`, or `assets/scripts/lib/`) with unit tests — never duplicate it inside a slice.

## 2. Layer & Ownership Rules (Enforced Automatically)
- **Blood (`sim/`):** `sim.core` has `deps: []`, `caps: []`. Slices (`sim/game/slices/<A>/`, e.g. `vehicle`, `character`, `npc`, `weapons`, `interiors`, `props`, `missions`) may depend on `sim.core` only — **never** on `sim/game/world` or `sim/game/slices/<B>`.
- **Web (`web/src/`):** `engine/*` never imports `slices/*` or `app/*`. `slices/<A>/*` may import `engine/*` and `slices/world-abi.ts` — **never** `slices/<B>/*` or `app/*`. Zero `@ts-ignore`.
- **Assets (`assets/scripts/`):** `lib/*` never imports `slices/*`. `slices/<A>/*` never imports `slices/<B>/*`.
- **Stage 2A -> 2B & Recursive Ownership (Loop v4.0):** Follow `docs/RECURSIVE_AGENTS.md` (`D0 -> D1 -> D2 -> D3`, max depth 3). Every node owning `>= 2` independent assets, `>= 2` independent slices/files, or `> ~200` SLOC across distinct concerns fans out in parallel with strictly disjoint `OWNED_PATHS` / `FORBIDDEN_PATHS` and `<= 25`-line handoffs. Stage 2A locks sim + lighting/calibration/clay FIRST; Stage 2B leads work against the frozen baseline. Stage 5 polishes strictly bottom-up (`L0 -> L1 -> L2 -> L3`) — `L0` fixes go in Blender `.py` (No-Band-Aid Rule). Composition roots (`sim/game/world/world.blood`, `web/src/app/bootstrap.ts`, `assets/scripts/build_all_assets.py`) stay locked until all child leaves return; `D0` Integrator wires 1-line registrations once and runs `npm --prefix web run map`.

## 3. Two-Tier ABI Discipline
- Protocol constants live in `sim/core/abi.blood` ↔ `web/src/engine/abi.ts`.
- World constants live in `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`.
- Always update BOTH sides of the pair in the same change (including `sim/game/ffi/wasm_exports.blood` smoke-test array sizes when `TELEMETRY_FLOATS`/`SNAPSHOT_FLOATS` change).
- Drive dynamic world lights/ground pools directly from Blood-emitted state (zero duplicated static anchor tables in `environment.ts`), and step transient client VFX/particle systems inside `world.apply_snapshot`.
- Reserve `flags` bits `0..3` and `input_bits` bits `0..3` for the engine; slice-local bits use `4..7`.

## 4. Hotspot Refactoring Triggers (Before Hitting Caps)
Check `web/tests/arch-budgets.json` before growing an existing file:
- Production file approaching `450` SLOC (e.g. `> 400` SLOC) -> split cohesive helpers into a sibling module in the same layer.
- Composition root approaching `300` SLOC -> push logic down into a slice or engine helper so roots stay pure wiring.
- Non-test Blood function approaching `cc > 30` or `exprs > 1000` -> extract a focused helper function.
- Dead files: remove unused `.ts`/`.py` modules or wire them from `web/*.html` / `build_all_assets.py`; keep `blood lint --dead --entry=sim.root sim` at `0`.

## 5. Fast Verification Commands
After structural changes, new exports, new files, or ABI updates:
```powershell
npm --prefix web run map          # regenerate docs/CODEBASE_MAP.json
npm --prefix web run verify:arch  # run all 7 machine-checked architecture gates
npm --prefix web run test:arch    # run negative + positive self-tests
```
Note: `verify-architecture.mjs --check` behavior for the map is built in (it fails if `docs/CODEBASE_MAP.json` is stale). Never hand-edit `docs/CODEBASE_MAP.json` or put volatile SLOC/CC counts in it.
