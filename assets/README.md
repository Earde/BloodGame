# BloodGame — 3D Asset Pipeline (Headless Blender 5.3 + Free CC0 Packs)

All 3D models are built or normalized reproducibly via headless Blender scripts (`blender --background --factory-startup --python ...`) and verified by the automated asset gate ([verify-assets.mjs](../web/tests/verify-assets.mjs)) before entering the game.

## Coordinate & Scale Convention

- **1 unit = 1 meter**, right-handed **Y-up** in glTF / Blood / Three.js.
- In Blender (Z-up, exported with `export_yup=True`):
  - **Forward (`yaw = 0`)**: `+Y` in Blender → **`-Z`** in glTF.
  - **Rear**: `-Y` in Blender → **`+Z`** in glTF.
  - **Ground plane**: `Z = 0.0` in Blender → **`Y = 0.0`** in glTF (tires must touch `Y = 0.0` within `±0.015m`).

## Scripts

- [build_sports_car.py](scripts/build_sports_car.py) — generates `web/public/assets/sports_car.glb` with exactly 3 single-material meshes (`car_body`, `car_trim`, `car_lights`) so all players render in **3 instanced draw calls total**.
- [normalize_pack_asset.py](scripts/normalize_pack_asset.py) — imports free CC0 packs (`.glb`, `.gltf`, `.fbx`, `.obj`), rotates to forward `-Z`, scales to target meter length, centers X/Z, seats bottom at `Y = 0.0`, optionally decimates, and exports `.glb`.

## Recommended Free CC0 Asset Sources

- **Kenney** (`kenney.nl/assets`): Car Kit, City Kit (Commercial / Suburban / Roads), Blocky/Mini Characters — clean CC0 low-poly style, ideal match for browser performance.
- **Quaternius** (`quaternius.com`): Ultimate Modular Street/City, Vehicles, Animated Characters — free CC0 packs with clean topology.
- **Poly Pizza** (`poly.pizza`): searchable individual CC0/CC-BY low-poly props & vehicles.

## Automated Validation

Run standalone:
```powershell
cd web && npm run verify:assets
```
Checks Khronos `gltf-validator` schema errors (`0`), required meshes, `COLOR_0` vertex colors, file size, triangle count, and world-space bounds against [asset-budgets.json](asset-budgets.json).
