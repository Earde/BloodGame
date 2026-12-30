"""Thin orchestrator for BloodGame's modular Blender 5.3 asset builders (Loop v2.3).

Supports building all assets or a comma-separated subset via `--only`:
  blender --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only sports_car.glb,palm_tree.glb
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import REPO_ROOT
from build_foliage_coast import (
    build_coast_rock,
    build_coastal_cliff,
    build_coastal_shrub,
    build_palm_tree,
)
from build_street_props import (
    build_coastal_bench,
    build_fire_hydrant,
    build_street_lamp,
)
from build_vehicle import build_sports_car


BUILDERS: dict[str, Callable[[str], None]] = {
    "sports_car.glb": build_sports_car,
    "street_lamp.glb": build_street_lamp,
    "fire_hydrant.glb": build_fire_hydrant,
    "palm_tree.glb": build_palm_tree,
    "coastal_shrub.glb": build_coastal_shrub,
    "coastal_bench.glb": build_coastal_bench,
    "coast_rock.glb": build_coast_rock,
    "coastal_cliff.glb": build_coastal_cliff,
}


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    parser.add_argument("--only", default="", help="Comma-separated list of GLB filenames to build")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    os.makedirs(args.out_dir, exist_ok=True)
    if args.only.strip():
        requested = [item.strip() for item in args.only.split(",") if item.strip()]
        unknown = [name for name in requested if name not in BUILDERS]
        if unknown:
            raise ValueError(f"Unknown --only asset(s): {', '.join(unknown)}. Valid: {', '.join(BUILDERS.keys())}")
        targets = requested
    else:
        targets = list(BUILDERS.keys())

    for name in targets:
        BUILDERS[name](args.out_dir)


if __name__ == "__main__":
    main()
