---
name: bloodgame-art-asset
description: Loop v5.1 CC0 sourcing scout, Blender 5.3 Stylized PBR builder pipeline (hard ARM occlusion, weighted normals, COLOR_0 bake, dome normals, LOD1), leaf self-turntable micro-loop, and Stage 2 8-tile live-pipeline Turntable Critic gate.
---

# BloodGame — CC0, HDRI & Blender 5.3 Asset Pipeline (Loop v5.1)

Read `docs/ART_BIBLE.md`, `docs/LIVING_WORLD.md`, and `docs/ARCHITECTURE.md` §2 (SSOT list of all `assets/scripts/lib/{blender_utils,pbr_materials,texture_utils}.py` helpers) first.

## 1. Zero Blind `bmesh` Hero Sculpting
Run `node assets/scripts/search_cc0_assets.mjs "<query>"` in Stage 1 and record the **CC0 Sourcing Table** in `docs/features/<NN>-<slug>.md`. Use real artist-made CC0/CC-BY models, PBR sets (`Diffuse` + `nor_gl` + `arm`), and HDRIs declared in `assets/manifest.json` -> `node assets/scripts/fetch_cc0_assets.mjs`.

## 2. Modular Blender 5.3 Slices & Fast Iteration
Fan out 1 `D2/D3` leaf per `.glb` under `assets/scripts/slices/<name>/` (never import sibling slices). `D0` wires 1-line entries into `assets/scripts/build_all_assets.py` `BUILDERS`.
```powershell
& $blenderExe --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only <file.glb>
node web/tests/verify-assets.mjs --asset <file.glb>
npm --prefix web run build
node web/tests/verify-turntable.mjs --asset <file.glb>
```
*(Each leaf inspects its 8 tiles via `read_file` and performs up to 2 micro-refinements before bubbling up; `--asset` skips overwriting `turntable-summary.json`. Stage 6 `L0` defects MUST fix Blender `.py`, never TS overrides.)*

## 3. Draw-Call & Blender 5.3 QA Rules
- **Material merging:** `<= 4–6` material groups per architectural GLB. Merge static hardware (rotors, calipers, brackets, mullions, frames) into shared slots; split only independently animated/shaded parts.
- **Blender 5.3 guardrails:** `export_yup=True` (`+Y -> -Z`, `Z=0 -> Y=0`); use `ensure_node_tree(mat)` (no `use_auto_smooth` / blind `use_nodes`); never aggressively `remove_doubles()` closed organic rocks; `downscale_scene_images(max_dim=1024)`; `export_lod1_glb`; per-asset cap `<= 8 MB`.
- **Mandatory QA:**
  - Dielectric sRGB **`[38, 230]`** (`assets/material-palette.json`, `256 px/m`).
  - `apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol` (`COLOR_0`), `transfer_dome_normals` (foliage), `make_clearcoat_paint_mat(coat_weight=1.0)`, dielectric Fresnel glass.
  - **Hard ARM/ORM `occlusionTexture`:** `verify-assets.mjs` fails by default unless `wire_gltf_occlusion` is wired.
  - Normal maps strictly `Non-Color` OpenGL `nor_gl` (blue mean `> 200`); zero negative/unapplied scales, flipped normals, coplanar z-fighting, or collapsed UVs.
  - Enterable buildings: real interior shell, separate hinged door mesh, tintable walls split from untinted trim, recessed dark reflective glazing, `>= 0.45 m` clearance, packed ORM scalar guard (`1, 1, '#fff'`), **warm concrete masonry plinths (`#8e8a82`, never charcoal slate)** sitting on concrete apron/sidewalk skirts (zero cel-outline creases or naked-asphalt placement).
  - **Architectural LOD1 & Signage (Loop v6.1):** Never run `decimate_object()` on sharp-edged architectural boxes/awnings (causes triangular roof/awning spikes); build clean exterior-only LOD1 shells with `16×16` stub textures instead. Reuse `SDF_GLYPHS`, `text_dist()`, and `strip_glb_lod1_suffixes()` from `assets/scripts/lib/texture_utils.py`. Set `lod1MaxBytes` and `requireCleanLod1MeshNames: true` in `assets/asset-budgets.json` for every new LOD1 asset; use `pack_jpeg_image()` from `arm_materials.py` instead of raw `foreach_set` JPEG saves; never set `vertexColors: false` when `COLOR_0` AO is baked. Align `lodDistSq` and companion `doorCullDistSq` (pinning vista slots to `lod1` on `medium`) so elevated overview cameras never straddle `full + lod1` double-pool draw spikes.

## 4. `assets/asset-budgets.json` & Stage 2 8-Tile Turntable Gate
Every `.glb` needs a budget entry plus optional `requireSkin`, `maxJoints`, `requiredAnimations`, and `turntable` metadata (`closeup`: `front | rear | head | top | center`, `poseClip`, `poseTime`, `tintMesh`, `tint`, `nightEmissives`). Verify with `npm --prefix web run verify:assets && node web/tests/test-verify-assets.mjs && npm --prefix web run verify:turntable`.

**8 tiles (`web/test-artifacts/turntables/<asset>.png`):** `front34`, `side + 1.8m scale bar` (check scale & `minY`), `rear34`, `closeup` (seams, cavities, **L0 signage glyph legibility**), `night` (selective glow vs dark glass), `top34`, `clay` (bevels, AO, zero flips/z-fighting), `roughness` (matte vs satin vs clearcoat/metal). A **flat `D0` `research` Turntable Critic** grades all sheets side-by-side against Tier 1 + Tier 2 refs (**`>= 8.0/10` per asset**, `0` critical) before Stage 3.
