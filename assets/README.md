# BloodGame — 3D Asset Pipeline (Headless Blender 5.3 + Free CC0 Packs)

All 3D models are built or normalized reproducibly via headless Blender scripts (`blender --background --factory-startup --python-exit-code 1 --python ...`) and verified by the automated asset gate ([verify-assets.mjs](../web/tests/verify-assets.mjs)) before entering the game.

## Coordinate & Scale Convention

- **1 unit = 1 meter**, right-handed **Y-up** in glTF / Blood / Three.js.
- In Blender (Z-up, exported with `export_yup=True`):
  - **Forward (`yaw = 0`)**: `+Y` in Blender → **`-Z`** in glTF.
  - **Rear**: `-Y` in Blender → **`+Z`** in glTF.
  - **Ground plane**: `Z = 0.0` in Blender → **`Y = 0.0`** in glTF (tires must touch `Y = 0.0` within `±0.02m`).

## Script Layout (`assets/scripts/`)

```
assets/scripts/
├── build_all_assets.py          # Thin orchestrator (--out-dir, --only)
├── fetch_cc0_assets.mjs         # Reproducible CC0 fetcher from manifest.json
├── lib/                         # Shared utilities (never imports slices/*)
│   ├── blender_utils.py         # Scene, bounds, decimation, centering, glTF export
│   └── pbr_materials.py         # Principled BSDF builders & mesh polish helpers
└── slices/                      # Independent asset slices (never cross-import)
    └── vehicle/
        └── sports_car.py        # Builds web/public/assets/sports_car.glb
```

### Layer & Budget Rules

- `lib/*` never imports from `slices/*`.
- `slices/<A>/*` never imports from `slices/<B>/*`.
- Every `.py` file under `assets/scripts/` (except `__init__.py`) must be transitively imported from `build_all_assets.py`.
- Production Python modules stay `<= 450` SLOC (`build_all_assets.py` `<= 300` SLOC).

### Building Assets

```powershell
# Build all registered GLBs
blender --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets

# Build a subset
blender --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only sports_car.glb
```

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
