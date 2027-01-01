"""Thin orchestrator for BloodGame Loop v5.1 Blender asset slice builders.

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
from slices.boulevard.coastal_bench import build_coastal_bench
from slices.boulevard.coastal_bollard import build_coastal_bollard
from slices.boulevard.deco_pavilion import build_deco_pavilion
from slices.boulevard.fire_hydrant import build_fire_hydrant
from slices.boulevard.palm_tree import build_palm_tree
from slices.boulevard.seawall_segment import build_seawall_segment
from slices.boulevard.streetlamp import build_streetlamp
from slices.character.protagonist import build_protagonist
from slices.foliage.coastal_fern import build_coastal_fern
from slices.foliage.coastal_hedgerow import build_coastal_hedgerow
from slices.foliage.coastal_shrub import build_coastal_shrub
from slices.foliage.limestone_boulder import build_limestone_boulder
from slices.fuel.fuel_canopy import build_fuel_canopy
from slices.fuel.fuel_door import build_fuel_door
from slices.fuel.fuel_pump import build_fuel_pump
from slices.fuel.fuel_store import build_fuel_store
from slices.interactions.security_door import build_security_door
from slices.interactions.stash_crate import build_stash_crate
from slices.interactions.stash_house import build_stash_house
from slices.interactions.weapon_crowbar import build_weapon_crowbar
from slices.interactions.weapon_pistol import build_weapon_pistol
from slices.interactions.weapon_rifle import build_weapon_rifle
from slices.skyline.coastal_shop import build_coastal_shop
from slices.skyline.coastal_shop_door import build_coastal_shop_door
from slices.skyline.coral_palms_apt import build_coral_palms_apt
from slices.skyline.coral_palms_apt_door import build_coral_palms_apt_door
from slices.skyline.deco_hotel import build_deco_hotel
from slices.skyline.deco_planter_wall import build_deco_planter_wall
from slices.skyline.deco_tower import build_deco_tower
from slices.skyline.hotel_atm import build_hotel_atm
from slices.skyline.neon_billboard import build_neon_billboard
from slices.traffic.vcpd_cruiser import build_vcpd_cruiser
from slices.traffic.vice_cruiser import build_vice_cruiser
from slices.vehicle.sports_car import build_sports_car


BUILDERS: dict[str, Callable[[str], None]] = {
    "sports_car.glb": build_sports_car,
    "protagonist.glb": build_protagonist,
    "weapon_pistol.glb": build_weapon_pistol,
    "weapon_crowbar.glb": build_weapon_crowbar,
    "weapon_rifle.glb": build_weapon_rifle,
    "stash_crate.glb": build_stash_crate,
    "security_door.glb": build_security_door,
    "stash_house.glb": build_stash_house,
    "streetlamp.glb": build_streetlamp,
    "fire_hydrant.glb": build_fire_hydrant,
    "palm_tree.glb": build_palm_tree,
    "seawall_segment.glb": build_seawall_segment,
    "deco_pavilion.glb": build_deco_pavilion,
    "coastal_bench.glb": build_coastal_bench,
    "coastal_bollard.glb": build_coastal_bollard,
    "fuel_store.glb": build_fuel_store,
    "fuel_canopy.glb": build_fuel_canopy,
    "fuel_pump.glb": build_fuel_pump,
    "fuel_door.glb": build_fuel_door,
    "deco_hotel.glb": build_deco_hotel,
    "coastal_shop.glb": build_coastal_shop,
    "coastal_shop_door.glb": build_coastal_shop_door,
    "coral_palms_apt.glb": build_coral_palms_apt,
    "coral_palms_apt_door.glb": build_coral_palms_apt_door,
    "deco_tower.glb": build_deco_tower,
    "deco_planter_wall.glb": build_deco_planter_wall,
    "neon_billboard.glb": build_neon_billboard,
    "hotel_atm.glb": build_hotel_atm,
    "vice_cruiser.glb": build_vice_cruiser,
    "vcpd_cruiser.glb": build_vcpd_cruiser,
    "coastal_shrub.glb": build_coastal_shrub,
    "coastal_fern.glb": build_coastal_fern,
    "coastal_hedgerow.glb": build_coastal_hedgerow,
    "limestone_boulder.glb": build_limestone_boulder,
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
        requested = [
            item if item in BUILDERS else (f"{item}.glb" if f"{item}.glb" in BUILDERS else item)
            for item in (part.strip() for part in args.only.split(",") if part.strip())
        ]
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
