---
name: bloodgame-art-asset
description: Reproducible Top-1% Stylized PBR 3D asset, PBR texture & HDRI pipeline for BloodGame (Poly Haven API manifest, artist-made CC0 models, Blender 5.3 normalization/trim-sheets, and mandatory HDRI Studio Turntable Gate). Use whenever sourcing, importing, normalizing, texturing, or budgeting .glb, HDRI, or PBR texture assets.
---

# BloodGame — Loop v2 Stylized PBR Asset & HDRI Pipeline

Read `docs/ART_BIBLE.md`, `docs/references/`, and `docs/PERFORMANCE_BUDGETS.md` **before** sourcing or building any asset.

## 1. Hard Rule: ZERO Blind `bmesh` Hero Sculpting

- **NEVER** hand-code hero vehicles, characters, or organic foliage (palms, trees, bushes) by stacking raw cubes/cylinders in Python `bmesh`.
- **ALWAYS** source **real artist-made CC0 / open-licensed 3D models**, **real PBR texture sets** (`Diffuse` + `nor_gl` + `arm`/`Rough`), and **real HDRIs** (Poly Haven, AmbientCG, Quaternius, Kenney, Mint CC0, or verified Sketchfab CC0/CC-BY).
- Register every external asset reproducibly in **`assets/manifest.json`** and fetch via:
  ```powershell
  node assets/scripts/fetch_cc0_assets.mjs
  ```
  (Poly Haven requests include custom `User-Agent`, MD5 verification, local cache skip, and auto-generated `assets/ATTRIBUTION.md`.)

## 2. Blender 5.3's Strict Role

Use headless Blender 5.3 Python (`assets/scripts/`) **only** for:
1. **Normalization (`normalize_pack_asset.py`)**: import artist-made `.glb`/`.gltf`/`.fbx`/`.obj`, align forward direction (`+Y` Blender -> `-Z` glTF), scale to metric units (`1 unit = 1m`), center X/Z, sit bottom flush at `Z = 0.0` (`Y = 0.0` in glTF), optional LOD/decimation.
2. **PBR Material & Texture Upgrades**: assign real PBR maps (`Diffuse`, `nor_gl`, `arm`/roughness/metalness, emissive masks) or clean baked trim sheets matching `docs/ART_BIBLE.md`.
3. **Modular Architecture Assembly**: build crisp multi-layer Art Deco building facades, curbs, sidewalks, storefronts, awnings, and road trim pieces **UV-mapped to real PBR texture sets** — never flat untextured solid boxes.

### Blender 5.3 Technical Guardrails
- `export_yup=True` maps Blender `(X, Y, Z)` -> glTF `(X, Z, -Y)` (forward Blender `+Y` -> glTF `-Z`, ground Blender `Z = 0.0` -> glTF `Y = 0.0`).
- Never use deprecated `Material.use_nodes = True`; check `if mat.node_tree is None: ...`.
- After `bmesh.ops.bevel(...)`, track `before_faces = set(bm.faces)` because original `BMFace` handles are invalidated.
- Keep material slots minimal (1 material = 1 draw call per instanced pool), power-of-two textures (`512–1024` for props/buildings, `1024–2048` max for roads/hero trim sheets), and respect `< 15 MB` total critical-path asset download.

## 3. Asset Budget Gate (`assets/asset-budgets.json`)

Every `.glb` in `web/public/assets/` **must** have an entry in `assets/asset-budgets.json` (bytes, triangles, required meshes, bounds incl. `minY` flush at `[-0.015, 0.015]`). Validate with:

```powershell
npm --prefix web run verify:assets
```

## 4. Mandatory HDRI Studio Turntable Gate

No `.glb` enters the game world without passing standalone 4-angle inspection under real golden-hour HDRI lighting:

```powershell
npm --prefix web run verify:turntable
```

This renders `front34`, `side`, `rear34`, and `top34` of every budgeted `.glb` against `web/public/assets/env/belfast_sunset_puresky_1k.hdr` into:
- `web/test-artifacts/turntables/<asset>.png`
- `web/test-artifacts/turntables/turntable-summary.json`

Inspect every turntable PNG **side-by-side with `docs/references/ref-01-hero-3quarter.jpg`**:
- Silhouette & bevel quality match artist-made craft (not blocky primitives)
- Clearcoat paint / tinted glass reflect the HDRI cleanly (no pitch-black glass)
- Tires / base sit flush on `y = 0.0` studio floor with crisp grounded contact shadow
- Zero shadow acne, zero inverted normals, zero floating sub-parts
