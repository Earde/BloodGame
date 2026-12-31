"""Blender 5.3 builder for the Vice Fuel hinged storefront door leaf (fuel_door.glb).

Design (matches docs/features/04-vice-fuel-service-station/refs/ref-detail.jpg):
- Single commercial aluminum storefront door leaf pivoted strictly on its hinge edge at (x=0, y=0)
  with minZ=0.0 (glTF minY=0.0), extending along +Y (glTF -Z) from 0.000 to 0.880 m.
- Two leaves placed at a 1.80 m doorway jamb spacing (one rotated 180 deg) meet with a 4 cm gap.
- Height 2.260 m, frame thickness 0.060 m (x in [-0.030, +0.030]).
- Dark anodized bronze/gunmetal aluminum stiles, top rail, wide bottom kickplate & recessed glazing
  beads; horizontal brushed chrome crash/push bar (z=1.020 m) with standoffs on both faces;
  recessed cylindrical lock rosette & keyway on both faces; double-sided tinted glass pane (alpha=0.42).

Exports EXACTLY 2 meshes: ``fuel_door_frame`` and ``fuel_door_glass`` with 3 materials, <= 1,400 tris.
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import mathutils
import numpy as np

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.arm_materials import (
    clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol,
)
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, apply_box_uv, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, hex_to_linear, tri_count, world_bounds,
)
from lib.pbr_materials import make_tinted_glass_mat
from lib.texture_utils import height_to_normal, hex_rgb_srgb, tileable_fbm

DOOR_W, DOOR_H, FRAME_T = 0.880, 2.260, 0.060
HALF_T = FRAME_T * 0.5
STILE_W, TOP_RAIL_H, BOT_RAIL_H = 0.088, 0.115, 0.285
PUSH_BAR_Z, LOCK_Z, LOCK_Y = 1.020, 0.885, 0.836
MAX_TRIS, TEX_SIZE = 1400, 256
MAT_BRONZE, MAT_CHROME = 0, 1


def _add_beveled_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    bevel_width: float = 0.004,
    segments: int = 1,
    mat_idx: int = 0,
) -> None:
    xf = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((*size, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vset = set(res["verts"])
    edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
    if bevel_width > 0.0 and edges:
        bev = bmesh.ops.bevel(
            bm, geom=edges, offset=min(bevel_width, min(size) * 0.45),
            segments=max(1, segments), profile=0.5, affect="EDGES", clamp_overlap=True,
        )
        vset.update(bev.get("verts", ()))
    live = {v for v in vset if v.is_valid}
    for f in {f for v in live for f in v.link_faces}:
        if all(v in live for v in f.verts):
            f.material_index = mat_idx
            f.smooth = True


def _add_cyl(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    depth: float,
    segments: int,
    mat_idx: int,
    rot: mathutils.Matrix | None = None,
) -> None:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=depth,
        matrix=xf,
    )
    vset = set(res["verts"])
    for f in {f for v in vset for f in v.link_faces}:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
            f.smooth = True


def _build_arm_mat(
    name: str,
    diff: np.ndarray,
    arm: np.ndarray,
    nor: np.ndarray,
    nor_str: float,
) -> bpy.types.Material:
    d_img = pack_jpeg_image(f"{name}_diff", diff, colorspace="sRGB", quality=88)
    a_img = pack_jpeg_image(f"{name}_arm", arm, colorspace="Non-Color", quality=92)
    n_img = pack_jpeg_image(f"{name}_nor_gl", clamp_nor_gl(nor, min_z=0.78), colorspace="Non-Color", quality=90)
    return make_arm_pbr_mat(f"mat_{name}", d_img, a_img, n_img, normal_strength=nor_str, double_sided=False)


def _build_materials() -> tuple[bpy.types.Material, bpy.types.Material, bpy.types.Material]:
    sz = TEX_SIZE
    # Dark anodized charcoal-aluminum (#2e333a..#40464f, rough [0.42..0.50], metallic 0.62).
    b_mac = tileable_fbm(sz, sz, 5, 5, 3, 23)
    b_grain = tileable_fbm(sz, sz, 4, 28, 2, 79)
    b_mix = np.clip(0.5 + b_mac * 0.9, 0.0, 1.0)[:, :, None]
    b_rgb = hex_rgb_srgb("#2e333a") * (1.0 - b_mix) + hex_rgb_srgb("#40464f") * b_mix
    b_diff = clamp_dielectric_srgb(b_rgb * (0.985 + 0.03 * b_grain[:, :, None]))
    b_ao = np.clip(0.84 + (b_mac + 0.5) * 0.16, 0.84, 1.0)
    b_rough = np.clip(0.46 + b_mac * 0.04 + b_grain * 0.015, 0.42, 0.50)
    b_arm = np.stack((b_ao, b_rough, np.full_like(b_rough, 0.62)), axis=-1).astype(np.float32)
    mat_bronze = _build_arm_mat(
        "fuel_door_bronze", b_diff, b_arm, height_to_normal(b_grain * 0.08 + b_mac * 0.18, 1.0), 0.24
    )

    # Brushed chrome/stainless push bar & lock hardware (#c0c6ce..#dbe0e6, rough [0.13..0.20], metallic 0.95).
    c_mac = tileable_fbm(sz, sz, 6, 6, 3, 107)
    c_brush = tileable_fbm(sz, sz, 32, 4, 2, 163)
    c_mix = np.clip(0.5 + c_mac * 0.8, 0.0, 1.0)[:, :, None]
    c_rgb = hex_rgb_srgb("#c0c6ce") * (1.0 - c_mix) + hex_rgb_srgb("#dbe0e6") * c_mix
    c_diff = clamp_dielectric_srgb(c_rgb * (0.97 + 0.06 * c_brush[:, :, None]))
    c_ao = np.clip(0.88 + (c_mac + 0.5) * 0.12, 0.88, 1.0)
    c_rough = np.clip(0.16 + c_mac * 0.03 + c_brush * 0.02, 0.13, 0.20)
    c_arm = np.stack((c_ao, c_rough, np.full_like(c_rough, 0.95)), axis=-1).astype(np.float32)
    mat_chrome = _build_arm_mat(
        "fuel_door_chrome", c_diff, c_arm, height_to_normal(c_brush * 0.60 + c_mac * 0.14, 0.85), 0.36
    )

    # Clear tinted double-sided storefront glass (alpha=0.42, roughness=0.04).
    mat_glass = make_tinted_glass_mat(
        "mat_fuel_door_glass",
        color=hex_to_linear("#223a4a"),
        roughness=0.04,
        metallic=0.14,
        ior=1.52,
        alpha=0.42,
        specular_ior_level=0.80,
    )
    mat_glass.use_backface_culling = False
    return mat_bronze, mat_chrome, mat_glass


def _build_frame(mat_bronze: bpy.types.Material, mat_chrome: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    gl_y0, gl_y1 = STILE_W, DOOR_W - STILE_W
    gl_z0, gl_z1 = BOT_RAIL_H, DOOR_H - TOP_RAIL_H
    gl_cy, gl_w = (gl_y0 + gl_y1) * 0.5, gl_y1 - gl_y0
    gl_cz, gl_h = (gl_z0 + gl_z1) * 0.5, gl_z1 - gl_z0

    # Outer stiles (strictly y in [0.000, 0.880], x in [-0.030, +0.030], z in [0.000, 2.260]).
    _add_beveled_box(bm, (0.0, STILE_W * 0.5, DOOR_H * 0.5), (FRAME_T, STILE_W, DOOR_H), 0.004, 1, MAT_BRONZE)
    _add_beveled_box(bm, (0.0, DOOR_W - STILE_W * 0.5, DOOR_H * 0.5), (FRAME_T, STILE_W, DOOR_H), 0.004, 1, MAT_BRONZE)

    # Top rail & wide bottom kickplate rail (slight overlap tucked cleanly inside stiles).
    rail_w = gl_w + 0.008
    _add_beveled_box(bm, (0.0, gl_cy, DOOR_H - TOP_RAIL_H * 0.5), (FRAME_T, rail_w, TOP_RAIL_H), 0.004, 1, MAT_BRONZE)
    _add_beveled_box(bm, (0.0, gl_cy, BOT_RAIL_H * 0.5), (FRAME_T, rail_w, BOT_RAIL_H), 0.004, 1, MAT_BRONZE)

    # Subtle recessed glazing stop beads framing the tinted pane on both faces (shadow reveal step).
    bead_t, bead_w = 0.032, 0.018
    _add_beveled_box(bm, (0.0, gl_y0 + bead_w * 0.5, gl_cz), (bead_t, bead_w, gl_h + 0.004), 0.002, 1, MAT_BRONZE)
    _add_beveled_box(bm, (0.0, gl_y1 - bead_w * 0.5, gl_cz), (bead_t, bead_w, gl_h + 0.004), 0.002, 1, MAT_BRONZE)
    _add_beveled_box(bm, (0.0, gl_cy, gl_z0 + bead_w * 0.5), (bead_t, gl_w + 0.004, bead_w), 0.002, 1, MAT_BRONZE)
    _add_beveled_box(bm, (0.0, gl_cy, gl_z1 - bead_w * 0.5), (bead_t, gl_w + 0.004, bead_w), 0.002, 1, MAT_BRONZE)

    # Proud beveled kickplate shield panels on both faces (z in [0.008, 0.252], catches grazing sunlight).
    for sx in (-1.0, 1.0):
        _add_beveled_box(
            bm, (sx * 0.0295, DOOR_W * 0.5, 0.130), (0.006, DOOR_W - 0.028, 0.242), 0.002, 1, MAT_BRONZE
        )

    # Horizontal brushed chrome crash/push bar (z = 1.020 m) + standoffs + flanges on both sides.
    rot_x = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")  # cylinder axis -> +Y (along door width)
    rot_y = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")  # cylinder axis -> +X (normal to door face)
    bar_x_off = HALF_T + 0.044
    for sx in (-1.0, 1.0):
        _add_cyl(bm, (sx * bar_x_off, DOOR_W * 0.5, PUSH_BAR_Z), 0.0135, DOOR_W - 0.088, 10, MAT_CHROME, rot_x)
        for sy in (0.056, DOOR_W - 0.056):
            _add_cyl(bm, (sx * (HALF_T + 0.022), sy, PUSH_BAR_Z), 0.010, 0.048, 8, MAT_CHROME, rot_y)
            _add_cyl(bm, (sx * (HALF_T + 0.003), sy, PUSH_BAR_Z), 0.023, 0.008, 10, MAT_CHROME, rot_y)

        # Recessed cylindrical lock rosette & keyway cylinder below push bar on meeting stile.
        _add_cyl(bm, (sx * (HALF_T + 0.0025), LOCK_Y, LOCK_Z), 0.024, 0.007, 10, MAT_CHROME, rot_y)
        _add_cyl(bm, (sx * (HALF_T + 0.0045), LOCK_Y, LOCK_Z), 0.013, 0.005, 8, MAT_BRONZE, rot_y)
        _add_beveled_box(
            bm, (sx * (HALF_T + 0.0072), LOCK_Y, LOCK_Z), (0.002, 0.0035, 0.014), 0.0006, 1, MAT_CHROME
        )

    # Flush latch strike plate on meeting stile edge (strictly y <= 0.880).
    _add_beveled_box(bm, (0.0, DOOR_W - 0.002, LOCK_Z), (0.028, 0.004, 0.092), 0.001, 1, MAT_CHROME)

    # Compact symmetric hinge knuckles along the hinge edge (strictly y >= 0.000).
    for hz in (0.240, 1.130, 2.020):
        for sx in (-1.0, 1.0):
            _add_cyl(bm, (sx * 0.027, 0.0085, hz), 0.0085, 0.088, 8, MAT_CHROME)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=1.0, layer_name="UVMap")
    me = bpy.data.meshes.new("fuel_door_frame")
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new("fuel_door_frame", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat_bronze)
    obj.data.materials.append(mat_chrome)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=85)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.28)
    soften_vcol(obj, ao_floor=0.74, ao_blend=0.40, curv_blend=0.28, height_floor=0.46)
    return obj


def _build_glass(mat_glass: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    gl_y0, gl_y1 = STILE_W + 0.012, DOOR_W - STILE_W - 0.012
    gl_z0, gl_z1 = BOT_RAIL_H + 0.012, DOOR_H - TOP_RAIL_H - 0.012
    xf = mathutils.Matrix.Translation((0.0, (gl_y0 + gl_y1) * 0.5, (gl_z0 + gl_z1) * 0.5)) @ (
        mathutils.Matrix.Diagonal((0.010, gl_y1 - gl_y0, gl_z1 - gl_z0, 1.0))
    )
    bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=1.0, layer_name="UVMap")
    me = bpy.data.meshes.new("fuel_door_glass")
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new("fuel_door_glass", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat_glass)
    for p in obj.data.polygons:
        p.use_smooth = False
    obj.data.update()
    return obj


def build_fuel_door(out_dir: str) -> None:
    """Build and export ``fuel_door.glb`` into ``out_dir``."""
    clear_scene()
    mat_bronze, mat_chrome, mat_glass = _build_materials()
    frame = _build_frame(mat_bronze, mat_chrome)
    glass = _build_glass(mat_glass)

    objs = [frame, glass]
    bmin, bmax = world_bounds(objs)
    if abs(bmin[2]) > 1e-5:
        shift = mathutils.Matrix.Translation((0.0, 0.0, -bmin[2]))
        for o in objs:
            o.data.transform(shift)
            o.data.update()
        bmin, bmax = world_bounds(objs)

    total_tris = sum(tri_count(o) for o in objs)
    assert total_tris <= MAX_TRIS, f"fuel_door tris={total_tris} exceeds cap {MAX_TRIS}"

    drop_unused_images()
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "fuel_door.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    print(
        f"FUEL_DOOR | {os.path.getsize(out_path):,} bytes | {total_tris} tris | "
        f"mats={len(bpy.data.materials)} | "
        f"X=[{bmin[0]:.4f}, {bmax[0]:.4f}] Y=[{bmin[1]:.4f}, {bmax[1]:.4f}] Z=[{bmin[2]:.4f}, {bmax[2]:.4f}]"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build fuel_door.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    build_fuel_door(os.path.abspath(_parse_args().out_dir))
