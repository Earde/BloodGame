---
name: bloodgame-art-asset
description: Reproducible Top-1% Stylized PBR 3D asset, PBR texture & HDRI pipeline for BloodGame (Poly Haven API manifest, modular Blender 5.3 builders, per-asset --only/--asset fast iteration, and hard Stage 1.5 HDRI Studio Turntable Critic gate). Use whenever sourcing, importing, normalizing, texturing, or budgeting .glb, HDRI, or PBR texture assets.
---

# BloodGame — Loop v2.3 Stylized PBR Asset & HDRI Pipeline

Read `docs/ART_BIBLE.md`, `docs/references/`, and `docs/PERFORMANCE_BUDGETS.md` **before** sourcing or building any asset.

## 1. Hard Rule: ZERO Blind `bmesh` Hero Sculpting

- **NEVER** hand-code hero vehicles, characters, or organic foliage (palms, trees, bushes) by stacking raw cubes/cylinders in Python `bmesh`.
- **ALWAYS** source **real artist-made CC0 / open-licensed 3D models**, **real PBR texture sets** (`Diffuse` + `nor_gl` + `arm`/`Rough`), and **real HDRIs** (Poly Haven, AmbientCG, Quaternius, Kenney, Mint CC0, or verified Sketchfab CC0/CC-BY).
- Register every external asset reproducibly in **`assets/manifest.json`** and fetch via:
  ```powershell
  node assets/scripts/fetch_cc0_assets.mjs
  ```

## 2. Modular Blender 5.3 Builders (`assets/scripts/`)

Keep builders split by domain so parallel Asset Specialist subagents never collide on one script:
- `assets/scripts/blender_utils.py` — shared scene/bounds/decimation/PBR/export helpers.
- `assets/scripts/build_vehicle.py` — hero vehicle (`sports_car.glb`).
- `assets/scripts/build_foliage_coast.py` — foliage & coastline (`palm_tree.glb`, `coastal_shrub.glb`, `coast_rock.glb`, `coastal_cliff.glb`).
- `assets/scripts/build_street_props.py` — interactive street props (`street_lamp.glb`, `fire_hydrant.glb`, `coastal_bench.glb`).
- `assets/scripts/build_all_assets.py` — thin orchestrator supporting `--only <file1.glb,file2.glb>`.

### Fast Single-Asset Iteration (~6s per asset)
```powershell
& $blenderExe --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only sports_car.glb
node web/tests/verify-assets.mjs --asset sports_car.glb
npm --prefix web run build
node web/tests/verify-turntable.mjs --asset sports_car.glb
```
*(Passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so partial runs never corrupt the full manifest report.)*

### Blender 5.3 Technical Guardrails
- `export_yup=True` maps Blender `(X, Y, Z)` -> glTF `(X, Z, -Y)` (forward Blender `+Y` -> glTF `-Z`, ground Blender `Z = 0.0` -> glTF `Y = 0.0`).
- Never rely on deprecated `Material.use_nodes = True` unconditionally; use `ensure_node_tree(mat)` from `blender_utils.py`.
- Never run aggressive `remove_doubles()` on unscaled closed organic meshes (`rock_07`, `boulder_01`) — it collapses geometry.
- Keep material slots minimal (1 material = 1 draw call per instanced pool), power-of-two textures (`512–1024` for props, `1024–2048` max for roads/hero trim sheets), and per-asset sanity caps (`<= 8 MB` in `assets/asset-budgets.json`, scaling total world via culling/streaming).

## 3. Asset Budget Gate (`assets/asset-budgets.json`)

Every `.glb` in `web/public/assets/` **must** have an entry in `assets/asset-budgets.json` (bytes, triangles, required meshes, bounds incl. `minY` flush at `[-0.02, 0.02]`). Validate with:

```powershell
npm --prefix web run verify:assets
```

## 4. Mandatory Stage 1.5 HDRI Studio Turntable Gate + Critic

No `.glb` enters the game world without passing standalone 4-angle inspection under real golden-hour HDRI lighting (`web/public/assets/env/qwantani_sunset_puresky_1k.hdr`):

```powershell
npm --prefix web run verify:turntable
```

This renders `front34`, `side`, `rear34`, and `top34` of every budgeted `.glb` into:
- `web/test-artifacts/turntables/<asset>.png`
- `web/test-artifacts/turntables/turntable-summary.json`

**Hard Stage 1.5 Gate:** Launch a fresh-context `research` **Turntable Critic** inspecting **all** turntable PNGs side-by-side with `docs/references/ref-01-hero-3quarter.jpg` and `ref-03-street-overview.jpg`. Every asset must score `>= 8.0 / 10` with zero silhouette, normal, z-fighting, alpha-cutout, or ground-contact defects before Stage 2 scene build begins.
