"""Thin orchestrator for BloodGame Loop v3.1 Blender asset slice builders.

Supports building all assets or a comma-separated subset via `--only`:
  blender --background --factory-startup --python-exit-code 1 --python assets/scripts/build_all_assets.py -- --out-dir web/public/assets --only sports_car.glb
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from lib.blender_utils import REPO_ROOT
from slices.vehicle.sports_car import build_sports_car


BUILDERS: dict[str, Callable[[str], None]] = {
    "sports_car.glb": build_sports_car,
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
