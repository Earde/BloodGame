---
name: bloodgame-art-asset
description: Reproducible Loop v5.1 Stylized PBR 3D asset, CC0 sourcing scout, palette contract (`assets/material-palette.json`), PBR/HDRI pipeline & Blender 5.3 builders (`make_beveled_box`, `make_bmesh_beveled_box`, `rounded_rect_pts`, `apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `downscale_scene_images(max_dim=1024)`, `export_lod1_glb`, `wire_gltf_occlusion` [hard gate], `encode_rgba_png`, `pack_rgba_png`, `load_image_np`, `make_clearcoat_paint_mat(coat_weight=1.0)`), leaf self-turntable micro-loop, `test-verify-assets.mjs`, and hard Stage 1.5 8-tile Turntable Critic gate.
---

# BloodGame — Loop v5.1 Stylized PBR Asset & HDRI Pipeline

Read `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, `docs/LIVING_WORLD.md`, `docs/references/`, and `docs/PERFORMANCE_BUDGETS.md` **before** sourcing or building any asset.

## 1. Hard Rule: ZERO Blind `bmesh` Hero Sculpting

- **NEVER** hand-code hero vehicles, characters, or organic foliage (palms, trees, bushes) by stacking raw cubes/cylinders in Python `bmesh`.
- **Stage 1.3 CC0 Sourcing Scout (Before ANY Blender `.py`):** Run `node assets/scripts/search_cc0_assets.mjs "<query>"` and record candidates + licenses in the **CC0 Sourcing Table** inside `docs/features/<NN>-<slug>.md`.
- **ALWAYS** source **real artist-made CC0 / open-licensed 3D models**, **real PBR texture sets** (`Diffuse` + `nor_gl` + `arm`/`Rough`), and **real HDRIs** (Poly Haven, AmbientCG, Quaternius, Kenney, Mint CC0, or verified Sketchfab CC0/CC-BY).
- Register every external asset reproducibly in **`assets/manifest.json`** and fetch via:
  ```powershell
  node assets/scripts/fetch_cc0_assets.mjs
  ```

## 2. Modular Blender 5.3 Builders (`assets/scripts/`)

Keep builders split by domain and follow **`docs/RECURSIVE_AGENTS.md`** (`D0 -> D1 Asset Domain Lead -> D2/D3 single-asset micro-specialist`, max depth 3) so parallel agents never collide or fill one context window:
- **Never-Fill-Context Rule:** Any `D1` Asset Domain Lead (Architecture, Street Furniture, Coastal Nature) covering `>= 2` independent `.glb` assets **must** spawn one `TypeName: "self"` micro-specialist per asset with disjoint `OWNED_PATHS` / `FORBIDDEN_PATHS`.
- `assets/material-palette.json` — canonical per-feature material slices (dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, texel density `256 px/m`).
- `assets/scripts/lib/blender_utils.py` — shared scene/bounds/decimation/export helpers plus required Loop v5.1 geometry/bake helpers: `make_beveled_box`, `make_bmesh_beveled_box`, `rounded_rect_pts`, `apply_bevel_and_weighted_normals` (`WEIGHTED_NORMAL` `FACE_AREA`, Blender 5.3 safe — **NO `use_auto_smooth`**), `bake_ao_cavity_height_vcol` (`COLOR_0`: `R=AO`, `G=curvature`, `B=height`), `transfer_dome_normals` (foliage), `downscale_scene_images(max_dim=1024)`, `export_lod1_glb`.
- `assets/scripts/lib/texture_utils.py` — shared procedural noise, normal, PNG-packing & image-loading helpers: `encode_rgb_png`, `encode_rgba_png`, `pack_rgb_png`, `pack_rgba_png`, `load_image_np`.
- `assets/scripts/lib/pbr_materials.py` — reusable Principled BSDF & glTF helpers incl. `wire_gltf_occlusion` (`glTF Material Output` `Occlusion` socket — **hard-enforced** by `verify-assets.mjs` for every ARM/ORM texture), `make_clearcoat_paint_mat(coat_weight=1.0)`, and dielectric Fresnel glass (`make_tinted_glass_mat`).
- `assets/scripts/slices/vehicle/sports_car.py` — hero vehicle slice (`sports_car.glb`).
- `assets/scripts/slices/<name>/` — future isolated asset slices (e.g., foliage, architecture, street props; never import sibling slices).
- `assets/scripts/build_all_assets.py` — thin orchestrator (locked during parallel fan-out; wired once by `D0` Integrator) supporting `--only <file1.glb,file2.glb>`.
- **Leaf Self-Turntable Micro-Loop Before Bubble-Up:** Each `D2/D3` asset leaf runs `--only <file.glb>`, `verify-assets.mjs --asset <file.glb>`, **AND** 8-tile `verify-turntable.mjs --asset <file.glb>`, visually inspects its own 8 tiles via `read_file` against both `docs/references/` and `docs/features/<NN>-<slug>/refs/`, and runs **up to 2 micro-refinements** before returning a `<= 25`-line handoff to `D1`. `D1` verifies domain-wide occupancy/clip/crush checks before bubbling up to `D0`.
- **No-Band-Aid Rule (Stage 5 `L0`):** Any geometry, UV, bevel, normal, `COLOR_0` bake, or occlusion defect MUST be fixed in Blender `.py` + re-run `--only` / `--asset` 8-tile turntable — never patched with TS material overrides.

### Fast Single-Asset Iteration (~6s per asset)
```powershell
& $blenderExe --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only sports_car.glb
node web/tests/verify-assets.mjs --asset sports_car.glb
npm --prefix web run build
node web/tests/verify-turntable.mjs --asset sports_car.glb
```
*(Passing `--asset` to `verify-turntable.mjs` skips overwriting `turntable-summary.json` so partial runs never corrupt the full manifest report.)*

### Material-Merging Draw-Call Discipline
Every unique material slot on a mesh costs an extra WebGL2 draw call per instanced batch — protect the `low <= 120` / `medium <= 200` / `high <= 280` draw-call budgets directly inside Blender:
- **Architectural GLBs:** Consolidate into **`<= 4–6` material groups** per building `.glb` (atlas/trim-sheet walls, roof/trim, glass, emissive signage, interior wood/floor, dark metal hardware).
- **Static Hardware Merging (`0` Extra Draw Calls):** Bake/join static hardware details — such as **brake rotors, calipers, reflector housings, brackets, window mullions, and door frames** — into existing compatible material slots (shared metal/trim/body atlas) instead of spawning separate single-use materials or detached tiny sub-meshes.
- Only split a separate mesh/material when runtime code genuinely requires independent motion, animation, or unique shader state (e.g., spinning wheels, openable/breakable doors, active headlights/brake-light emissives).

### Blender 5.3 Technical Guardrails
- `export_yup=True` maps Blender `(X, Y, Z)` -> glTF `(X, Z, -Y)` (forward Blender `+Y` -> glTF `-Z`, ground Blender `Z = 0.0` -> glTF `Y = 0.0`).
- Never rely on deprecated `Material.use_nodes = True` unconditionally; use `ensure_node_tree(mat)` from `blender_utils.py`.
- Never run aggressive `remove_doubles()` on unscaled closed organic meshes (`rock_07`, `boulder_01`) — it collapses geometry.
- Keep power-of-two textures (`downscale_scene_images(max_dim=1024)`; `512–1024` for props, `1024–2048` max for roads/hero trim sheets) and per-asset sanity caps (`<= 8 MB` in `assets/asset-budgets.json`, scaling total world via culling/streaming). Export distant variants via `export_lod1_glb`.

### Distilled Blender QA Rules (Verify Before Export)
- **Palette Contract & Dielectric Albedo Luminance Sanity:** Author against `assets/material-palette.json` (`256 px/m` texel density, bevel radii, roughness bands) and keep non-metallic base color textures/factors inside **sRGB `[38, 230]`** (no pure `#000` black rubber/asphalt or clipped `#FFF` stucco/walls; see `docs/SHADER_COOKBOOK.md` §2).
- **Weighted Normals, `COLOR_0` & glTF Occlusion:** Run `apply_bevel_and_weighted_normals` (`WEIGHTED_NORMAL` `FACE_AREA`, never `use_auto_smooth`), `bake_ao_cavity_height_vcol` (`COLOR_0`: `R=AO`, `G=curvature`, `B=height`), `transfer_dome_normals` on foliage, and `wire_gltf_occlusion` (`glTF Material Output` `Occlusion` socket). Use `make_clearcoat_paint_mat(coat_weight=1.0)` for car/lacquer coats and dielectric Fresnel glass for glazing.
- **Normal Map Blue Channel Sanity:** Set normal maps strictly to **`Non-Color` color space** (tangent-space OpenGL `nor_gl`) and verify blue-channel mean **`> 200`** (0–255 scale) so normals aren't accidentally sRGB-encoded, inverted, or blank/flat-crushed.
- **Geometry & Transform Integrity:** Zero z-fighting or back-to-back coplanar faces (offset trim/decals clearly and delete occluded interior duplicates), zero flipped normals (`Recalculate Outside` / verify face orientation), and **zero unapplied or negative scales** (`scale == (1, 1, 1)` applied before export — negative scales flip winding & normals in glTF/WebGL2).
- **UV Coverage Sanity:** Ensure meshes carry valid non-degenerate UVs within expected texel density (no collapsed zero-area islands, extreme stretching, or unintentional overlap on baked/unique sheets).
- **Foliage Spherical / Dome Normal Transfer:** Transfer palm-crown and shrub vertex normals from a smooth enclosing sphere/dome (slightly upward-biased toward `+Z` in Blender / `+Y` in glTF) so foliage reads as cohesive sunlit volumes rather than flat dark cards (`docs/SHADER_COOKBOOK.md` §5).
- **Enterable Architecture Requirements (`docs/LIVING_WORLD.md`):** Zero fake unenterable buildings ever. Every building `.glb` must have:
  - An **open, real interior shell** (inner walls, floor, ceiling, window openings with proper thickness — no hollow single-sided facades).
  - **Separate openable/breakable door meshes** hinged and sized flush inside the doorway opening (never welded into the wall mesh).
  - **Separate tintable wall vs untinted trim/pilaster/awning slots** (never apply whole-building monochromatic `setColorAt`), plus **recessed dark reflective glazing over real interior depth** (never flat gray daytime stickers or solid orange night slabs).
  - **Packed ORM scalar guard:** meshes with packed `roughnessMap`/`metalnessMap` must keep TS scalar overrides at `roughness = 1.0`, `metalness = 1.0`, `color = '#ffffff'`.
  - **Interior furniture / storytelling props** visible through windows and playable upon entry, maintaining **`>= 0.45 m` clearance** along drive-in/walkable lanes.

## 3. Asset Budget Gate & Turntable Config (`assets/asset-budgets.json`)

Every `.glb` in `web/public/assets/` **must** have an entry in `assets/asset-budgets.json` (bytes, triangles, required meshes, bounds incl. `minY` flush at declared ground/pivot contact). Optional `turntable` metadata configures the generic studio turntable (`web/src/turntable.ts` — incl. generic emissive detection + `nightEmissives` override) per asset class without editing code:

```json
"turntable": {
  "closeup": "front | rear | head | top | center",
  "tintMesh": "<optional mesh name for preview tint>",
  "tint": "#rrggbb",
  "nightEmissives": ["<optional mesh or material override>"]
}
```
Use `"rear"` for vehicle taillights/diffusers, `"head"` for characters/NPC faces or tall lamp heads, `"top"` for roofs/foliage/planters, `"center"` for weapons/doors/signs/UI panels, and `"front"` (default) otherwise. Validate with `verify-assets.mjs` and its self-test `test-verify-assets.mjs` (normal-map blue channel, `COLOR_0` non-uniformity, UV span, archetype material caps):

```powershell
npm --prefix web run verify:assets
node web/tests/test-verify-assets.mjs
```

## 4. Mandatory Stage 1.5 8-Tile Live-Pipeline Turntable Gate

No `.glb` enters the game world without passing standalone **8-tile live-pipeline `createRenderPipeline`** inspection under real golden-hour HDRI lighting (`web/public/assets/env/qwantani_sunset_puresky_1k.hdr`), `AgX` + cobalt `N8AO` + sRGB `SMAA`, and night pass:

```powershell
npm --prefix web run verify:turntable
```

This renders an **8-tile sheet** — **`front34`, `side + 1.8m scale bar`, `rear34`, `closeup`, `night`, `top34`, `clay`, `roughness`** — with quantitative occupancy/clip/crush checks into:
- `web/test-artifacts/turntables/<asset>.png`
- `web/test-artifacts/turntables/turntable-summary.json`

### Required Inspection Focus on `closeup`, `night`, `clay` & `roughness` Tiles
- **`side + 1.8m scale bar`:** Verify real-world physical scale against the `1.8m` human reference bar and flush `minY` contact.
- **`clay` & `roughness` tiles:** Confirm clean bevel/weighted-normal silhouette reads, `COLOR_0` AO/cavity grounding, zero z-fighting/flipped normals, and crisp matte-vs-satin-vs-clearcoat/metal roughness separation.
- **`closeup` tile:**
  - *Vehicles:* recessed light cavities, brake discs/calipers (merged into shared metal slot), dielectric Fresnel glass, panel/UV seams.
  - *Characters / NPCs:* face/hand silhouette readability, clothing fabric roughness vs skin/leather/metal, clean joints & neck/hair seams.
  - *Weapons / Equipment:* receiver bevels, sights/optic depth, grip ergonomics/texture, metal wear contrast, clean rail/barrel merges.
  - *Architecture & Interiors:* wall-vs-trim multi-material tint split, recessed dark reflective/parallax glazing over interior depth, doorway thickness & hinges, and **L0 signage glyph legibility** (crisp stroke weight, aspect-matched UVs, zero clipped/overlapping letters).
  - *Props & Foliage:* chamfered bevels, packed ORM scalar hygiene, spherical/dome crown normals, clean UV edges & `minY` contact.
- **`night` tile:**
  - Selective HDR emissive glow (headlights, brake lights, neon signs, lamp bulbs, weapon optics, window backlighting) without blowing out trim; unlit glass stays dark with crisp Fresnel reflection; clearcoat/metal/wet surfaces catch sharp specular contrast against dark sky/ground.

**Hard Stage 1.5 Gate:** `D0` launches a **flat** fresh-context `research` **Turntable Critic** (never nested under a `D1` Lead) inspecting **all** 8-tile live-pipeline turntable PNGs side-by-side with `docs/references/` (Global Craft Bar) and `docs/features/<NN>-<slug>/refs/` (Feature Composition Bar). Every asset must score **`>= 8.0 / 10`** with passing occupancy/clip/crush checks and zero silhouette, material-slot bloat, normal, z-fighting, alpha-cutout, `closeup`, `night`, `clay`, `roughness`, or ground-contact defects before Stage 2A begins.
