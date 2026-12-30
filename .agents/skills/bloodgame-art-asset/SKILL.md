---
name: bloodgame-art-asset
description: Reproducible Top-1% Stylized PBR 3D asset, PBR texture & HDRI pipeline for BloodGame (Poly Haven API manifest, modular Blender 5.3 builders, Blender QA sanity checks, foliage spherical normals, enterable architecture, per-asset --only/--asset fast iteration, and hard Stage 1.5 HDRI Studio Turntable Critic gate). Use whenever sourcing, importing, normalizing, texturing, or budgeting .glb, HDRI, or PBR texture assets.
---

# BloodGame — Loop v3.2 Stylized PBR Asset & HDRI Pipeline

Read `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, `docs/LIVING_WORLD.md`, `docs/references/`, and `docs/PERFORMANCE_BUDGETS.md` **before** sourcing or building any asset.

## 1. Hard Rule: ZERO Blind `bmesh` Hero Sculpting

- **NEVER** hand-code hero vehicles, characters, or organic foliage (palms, trees, bushes) by stacking raw cubes/cylinders in Python `bmesh`.
- **ALWAYS** source **real artist-made CC0 / open-licensed 3D models**, **real PBR texture sets** (`Diffuse` + `nor_gl` + `arm`/`Rough`), and **real HDRIs** (Poly Haven, AmbientCG, Quaternius, Kenney, Mint CC0, or verified Sketchfab CC0/CC-BY).
- Register every external asset reproducibly in **`assets/manifest.json`** and fetch via:
  ```powershell
  node assets/scripts/fetch_cc0_assets.mjs
  ```

## 2. Modular Blender 5.3 Builders (`assets/scripts/`)

Keep builders split by domain and follow **`docs/RECURSIVE_AGENTS.md`** (`D0 -> D1 Asset Domain Lead -> D2/D3 single-asset micro-specialist`, max depth 3) so parallel agents never collide or fill one context window:
- **Never-Fill-Context Rule:** Any `D1` Asset Domain Lead (Architecture, Street Furniture, Coastal Nature) covering `>= 2` independent `.glb` assets **must** spawn one `TypeName: "self"` micro-specialist per asset with disjoint `OWNED_PATHS` / `FORBIDDEN_PATHS`.
- `assets/scripts/lib/blender_utils.py` — shared scene/bounds/decimation/export helpers.
- `assets/scripts/lib/pbr_materials.py` — reusable Principled BSDF & mesh polish helpers.
- `assets/scripts/slices/vehicle/sports_car.py` — hero vehicle slice (`sports_car.glb`).
- `assets/scripts/slices/<name>/` — future isolated asset slices (e.g., foliage, architecture, street props; never import sibling slices).
- `assets/scripts/build_all_assets.py` — thin orchestrator (locked during parallel fan-out; wired once by `D0` Integrator) supporting `--only <file1.glb,file2.glb>`.
- **Local Gate Before Bubble-Up:** Leaves run `--only <file.glb>` + `verify-assets.mjs --asset <file.glb>`; `D1` Leads run `verify-turntable.mjs --asset <list>`, inspect PNGs, and may run an optional fast `research` Domain Visual Pre-Critic before returning a `<= 25`-line handoff to `D0`.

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

### Distilled Blender QA Rules (Verify Before Export)
- **Dielectric Albedo Luminance Sanity:** Keep non-metallic base color textures/factors inside **sRGB `50–200`** (no pure `#000` black rubber/asphalt or clipped `#FFF` stucco/walls; see `docs/SHADER_COOKBOOK.md` §2).
- **Normal Map Blue Channel Sanity:** Set normal maps strictly to **`Non-Color` color space** (tangent-space OpenGL `nor_gl`) and verify blue-channel mean **`> 200`** (0–255 scale) so normals aren't accidentally sRGB-encoded, inverted, or blank/flat-crushed.
- **Geometry & Transform Integrity:** Zero z-fighting or back-to-back coplanar faces (offset trim/decals clearly and delete occluded interior duplicates), zero flipped normals (`Recalculate Outside` / verify face orientation), and **zero unapplied or negative scales** (`scale == (1, 1, 1)` applied before export — negative scales flip winding & normals in glTF/WebGL2).
- **UV Coverage Sanity:** Ensure meshes carry valid non-degenerate UVs within expected texel density (no collapsed zero-area islands, extreme stretching, or unintentional overlap on baked/unique sheets).
- **Foliage Spherical / Dome Normal Transfer:** Transfer palm-crown and shrub vertex normals from a smooth enclosing sphere/dome (slightly upward-biased toward `+Z` in Blender / `+Y` in glTF) so foliage reads as cohesive sunlit volumes rather than flat dark cards (`docs/SHADER_COOKBOOK.md` §5).
- **Enterable Architecture Requirements (`docs/LIVING_WORLD.md`):** Zero fake unenterable buildings ever. Every building `.glb` must have:
  - An **open, real interior shell** (inner walls, floor, ceiling, window openings with proper thickness — no hollow single-sided facades).
  - **Separate openable/breakable door meshes** hinged and sized flush inside the doorway opening (never welded into the wall mesh).
  - **Interior furniture / storytelling props** visible through windows and playable upon entry.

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

**Hard Stage 1.5 Gate:** `D0` launches a **flat** fresh-context `research` **Turntable Critic** (never nested under a `D1` Lead) inspecting **all** turntable PNGs side-by-side with `docs/references/ref-01-hero-3quarter.jpg` and `ref-03-street-overview.jpg`. Every asset must score `>= 8.0 / 10` with zero silhouette, normal, z-fighting, alpha-cutout, or ground-contact defects before Stage 2 scene build begins.
