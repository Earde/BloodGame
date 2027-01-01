"""Blender 5.3 builder for the brushed-brass & glass Coastal Shop door leaf (coastal_shop_door.glb).

Pivoted strictly on its hinge edge at (x=0, y=0) with minZ=0.0, extending along +Y [0.00..0.88m],
height 2.36m, thickness 0.06m. Exports 2 meshes: shop_door_frame and shop_door_glass.
"""

from __future__ import annotations

import argparse, math, os, sys
import bmesh, bpy, mathutils, numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, apply_box_uv, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, hex_to_linear, tri_count, world_bounds,
)
from lib.pbr_materials import make_tinted_glass_mat
from lib.texture_utils import height_to_normal, hex_rgb_srgb, tileable_fbm

DOOR_W, DOOR_H, FRAME_T = 0.880, 2.360, 0.060
STILE_W, TOP_RAIL_H, BOT_RAIL_H = 0.090, 0.120, 0.340


def _add_box(bm: bmesh.types.BMesh, center: tuple[float, float, float], size: tuple[float, float, float], bev: float = 0.004) -> None:
    xf = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((*size, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
    if bev > 0.0 and edges:
        bmesh.ops.bevel(bm, geom=edges, offset=min(bev, min(size) * 0.42), segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)


def _add_cyl(bm: bmesh.types.BMesh, center: tuple[float, float, float], r: float, d: float, rot: mathutils.Matrix | None = None) -> None:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=12, radius1=r, radius2=r, depth=d, matrix=xf)


def _build_brass_mat() -> bpy.types.Material:
    sz = 128
    br = tileable_fbm(sz, sz, 4, 24, 2, 31)
    rgb = np.clip(hex_rgb_srgb("#d8ae58")[None, None, :] * (0.93 + br[:, :, None] * 0.12), 0.15, 0.92)
    arm = np.stack((np.full((sz, sz), 0.96), np.clip(0.19 + br * 0.06, 0.18, 0.28), np.full((sz, sz), 0.94)), -1).astype(np.float32)
    nor = clamp_nor_gl(height_to_normal(br * 0.18, strength=0.6), min_z=0.80)
    return make_arm_pbr_mat("shop_door_brass_pbr", pack_jpeg_image("shop_door_brass_diff", rgb, "sRGB", 88),
                            pack_jpeg_image("shop_door_brass_arm", arm, "Non-Color", 90),
                            pack_jpeg_image("shop_door_brass_nor_gl", nor, "Non-Color", 90), normal_strength=0.55)


def _build_frame(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Left/right stiles, lower kickplate band, top rail, mid transom rail & inner glazing beads.
    _add_box(bm, (0.0, STILE_W * 0.5, DOOR_H * 0.5), (FRAME_T, STILE_W, DOOR_H))
    _add_box(bm, (0.0, DOOR_W - STILE_W * 0.5, DOOR_H * 0.5), (FRAME_T, STILE_W, DOOR_H))
    _add_box(bm, (0.0, DOOR_W * 0.5, BOT_RAIL_H * 0.5), (FRAME_T, DOOR_W - STILE_W * 1.6, BOT_RAIL_H))
    _add_box(bm, (0.0, DOOR_W * 0.5, 0.11), (FRAME_T + 0.012, DOOR_W - 0.02, 0.20), bev=0.005)
    _add_box(bm, (0.0, DOOR_W * 0.5, DOOR_H - TOP_RAIL_H * 0.5), (FRAME_T, DOOR_W - STILE_W * 1.6, TOP_RAIL_H))
    _add_box(bm, (0.0, DOOR_W * 0.5, 0.92), (FRAME_T * 0.94, DOOR_W - STILE_W * 1.6, 0.068))
    # Beveled inner glazing beads around upper & lower panes.
    for gz0, gz1 in ((BOT_RAIL_H + 0.01, 0.885), (0.955, DOOR_H - TOP_RAIL_H - 0.01)):
        _add_box(bm, (0.0, STILE_W + 0.014, (gz0 + gz1) * 0.5), (0.036, 0.024, gz1 - gz0), bev=0.003)
        _add_box(bm, (0.0, DOOR_W - STILE_W - 0.014, (gz0 + gz1) * 0.5), (0.036, 0.024, gz1 - gz0), bev=0.003)
    # Dual-sided cylindrical brass D-pull handles on the meeting edge.
    rot_x = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")
    for sx in (-1.0, 1.0):
        hx = sx * (FRAME_T * 0.5 + 0.056)
        _add_cyl(bm, (hx, 0.77, 1.04), 0.017, 0.36)
        for hz in (0.87, 1.21):
            _add_cyl(bm, (sx * (FRAME_T * 0.5 + 0.028), 0.77, hz), 0.013, 0.062, rot_x)
            _add_cyl(bm, (sx * (FRAME_T * 0.5 + 0.006), 0.77, hz), 0.028, 0.014, rot_x)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    apply_box_uv(bm, scale=0.8)
    me = bpy.data.meshes.new("shop_door_frame")
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new("shop_door_frame", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=60)
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=0.82, ao_blend=0.30, curv_blend=0.22, height_floor=0.58)
    return obj


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    _add_box(bm, (0.0, DOOR_W * 0.5, (BOT_RAIL_H + DOOR_H - TOP_RAIL_H) * 0.5),
             (0.014, DOOR_W - STILE_W * 1.9, DOOR_H - TOP_RAIL_H - BOT_RAIL_H), bev=0.0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("shop_door_glass")
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new("shop_door_glass", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def build_coastal_shop_door(out_dir: str) -> None:
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    glass_mat = make_tinted_glass_mat("shop_door_glass_mat", color=hex_to_linear("#263848"), roughness=0.06, alpha=0.42)
    objs = [_build_frame(_build_brass_mat()), _build_glass(glass_mat)]
    drop_unused_images()
    out_path = os.path.join(out_dir, "coastal_shop_door.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds(objs)
    print(f"COASTAL_SHOP_DOOR | tris={sum(tri_count(o) for o in objs)} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Build coastal_shop_door.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_coastal_shop_door(os.path.abspath(p.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []).out_dir))
