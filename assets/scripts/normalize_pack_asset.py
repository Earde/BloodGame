"""Reusable headless Blender 5.3 normalizer for free CC0 asset packs (Kenney, Quaternius, Poly Pizza).

Usage:
  blender --background --factory-startup --python assets/scripts/normalize_pack_asset.py -- \
    --in raw/kenney_sedan.glb --out web/public/assets/sedan.glb --length 4.5 --yaw-deg 180 --decimate 1.0
"""

from __future__ import annotations

import math
import os
import sys
import bpy
from mathutils import Vector


def parse_args() -> dict[str, str]:
    argv = sys.argv
    opts: dict[str, str] = {}
    if "--" in argv:
        args = argv[argv.index("--") + 1 :]
        i = 0
        while i < len(args):
            if args[i].startswith("--") and i + 1 < len(args):
                opts[args[i][2:]] = args[i + 1]
                i += 2
            else:
                i += 1
    return opts


def import_asset(path: str) -> None:
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    else:
        raise ValueError(f"Unsupported input format: {ext}")


def world_bounds(meshes: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    mins = Vector((float("inf"), float("inf"), float("inf")))
    maxs = Vector((float("-inf"), float("-inf"), float("-inf")))
    for obj in meshes:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
    return mins, maxs


def main() -> None:
    opts = parse_args()
    in_path = os.path.abspath(opts["in"])
    out_path = os.path.abspath(opts["out"])
    target_length = float(opts.get("length", "0"))
    yaw_deg = float(opts.get("yaw-deg", "0"))
    decimate_ratio = float(opts.get("decimate", "1.0"))

    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_asset(in_path)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects found in {in_path}")

    # Optional Z-up yaw rotation so front faces +Y in Blender (-> -Z in glTF).
    if abs(yaw_deg) > 1e-4:
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.transform.rotate(value=math.radians(yaw_deg), orient_axis="Z")
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # Optional scale normalization by Y-length (or largest horizontal axis).
    mins, maxs = world_bounds(meshes)
    cur_len = max(maxs.y - mins.y, 1e-5)
    if target_length > 0.0:
        scale_f = target_length / cur_len
        for o in meshes:
            o.scale = (o.scale.x * scale_f, o.scale.y * scale_f, o.scale.z * scale_f)
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    # Center X/Y and seat bottom flush at Blender Z = 0.0 (-> glTF Y = 0.0).
    mins, maxs = world_bounds(meshes)
    offset = Vector((-(mins.x + maxs.x) * 0.5, -(mins.y + maxs.y) * 0.5, -mins.z))
    for o in meshes:
        o.location += offset
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # Optional decimation for browser performance budgets.
    if 0.05 <= decimate_ratio < 0.999:
        for o in meshes:
            mod = o.modifiers.new(name="Decimate", type="DECIMATE")
            mod.ratio = decimate_ratio
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=mod.name)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"Normalized asset exported: {out_path}")


if __name__ == "__main__":
    main()
