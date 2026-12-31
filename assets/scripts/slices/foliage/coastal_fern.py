"""Blender 5.3 builder for Vice Coast rosette fern (coastal_fern.glb + coastal_fern_lod1.glb).

Source: CC0 Poly Haven `fern_02` (assets/sources/fern_02/fern_02_1k.gltf).
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
import bmesh
import mathutils
import numpy as np

SCRIPT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if SCRIPT_ROOT not in sys.path:
    sys.path.insert(0, SCRIPT_ROOT)

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_transform_and_unparent, bake_ao_cavity_height_vcol, clear_scene,
    drop_unused_images, export_glb, mesh_objs, reground_z0, transfer_dome_normals, tri_count, world_bounds,
)
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png, pack_rgba_png
from slices.foliage.foliage_common import decimate_part, export_foliage_lod1, iter_vert_components

ASSET_NAME = "coastal_fern"
MESH_NAME = "fern_fronds"
LOD0_TARGET_TRIS = 2150
TEX_SIZE = 512

# Rosette placement: (node_name_prefix, yaw_deg, radial_offset_m, z_lift_m, scale_xy, scale_z, tilt_deg)
CLUSTER_LAYOUT = (
    ("fern_02_b", 12.0, 0.14, 0.00, 1.00, 1.02, 16.0),
    ("fern_02_c", 188.0, 0.14, 0.01, 1.02, 0.98, 20.0),
    ("fern_02_a", 96.0, 0.15, 0.02, 1.02, 1.08, 24.0),
    ("fern_02_d", 278.0, 0.14, 0.01, 1.00, 1.04, 14.0),
)


def _build_fern_material() -> bpy.types.Material:
    """Pack calibrated 512px RGBA, ARM, and OpenGL normal textures for coastal_fern_pbr."""
    tex_dir = os.path.join(SOURCES_DIR, "fern_02", "textures")
    paths = [os.path.join(tex_dir, f"fern_02_{k}_1k.{e}") for k, e in (("diff", "jpg"), ("alpha", "png"), ("arm", "jpg"), ("nor_gl", "jpg"))]
    for p in paths:
        if not os.path.exists(p): raise FileNotFoundError(f"Missing CC0 fern_02 texture: {p}")

    diff_np = load_image_np(paths[0], colorspace="sRGB", scale_dim=TEX_SIZE, channels=3)
    alpha_clean = np.clip(load_image_np(paths[1], colorspace="Non-Color", scale_dim=TEX_SIZE, channels=1)[:, :, 0], 0.0, 1.0)
    arm_np = load_image_np(paths[2], colorspace="Non-Color", scale_dim=TEX_SIZE, channels=3)
    nor_np = load_image_np(paths[3], colorspace="Non-Color", scale_dim=TEX_SIZE, channels=3)
    assert float(alpha_clean.min()) < 0.2 and float(alpha_clean.max()) > 0.8, "fern_02 alpha mask range unexpected"

    # Lift toward vibrant tropical Vice Coast fern green while curbing blown-out tip highlights.
    target_green = hex_rgb_srgb("#528c42")[None, None, :]
    sun_edge_tint = hex_rgb_srgb("#629640")[None, None, :]
    luma = 0.2126 * diff_np[:, :, 0] + 0.7152 * diff_np[:, :, 1] + 0.0722 * diff_np[:, :, 2]
    fg_mask = alpha_clean > 0.35
    mean_luma = max(1e-4, float(np.mean(luma[fg_mask])) if np.any(fg_mask) else 0.35)
    rel = np.clip(luma / mean_luma, 0.50, 1.18)
    edge_mix = np.clip((rel - 1.0) * 1.05, 0.0, 1.0)[:, :, None]
    lifted = (diff_np * 0.46 + target_green * 0.54) * (0.78 + 0.20 * rel[:, :, None])
    lifted = lifted * (1.0 - edge_mix * 0.14) + sun_edge_tint * (edge_mix * 0.14)
    # Bleed green into transparent texels to avoid dark mipmap fringes around pinnae.
    rgb = clamp_dielectric_srgb(np.where(alpha_clean[:, :, None] > 0.08, lifted, target_green * 0.88))
    rgba = np.concatenate((rgb, alpha_clean[:, :, None]), axis=-1)

    ao = np.clip(0.45 + arm_np[:, :, 0] * 0.55, 0.45, 1.0)
    rough = np.clip(0.54 + (arm_np[:, :, 1] - 0.50) * 0.68, 0.52, 0.74)
    arm_out = np.stack((ao, rough, np.zeros_like(ao)), axis=-1).astype(np.float32)

    nor_out = clamp_nor_gl(nor_np, min_z=0.65)
    blue_mean = float(np.mean(nor_out[:, :, 2]) * 255.0)
    assert blue_mean > 200.0, f"fern_02 nor_gl blue mean {blue_mean:.1f} <= 200"

    diff_img = pack_rgba_png("coastal_fern_diff", rgba, colorspace="sRGB", flip_y=True, verify=True)
    arm_img = pack_rgb_png("coastal_fern_arm", arm_out, colorspace="Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("coastal_fern_nor_gl", nor_out, colorspace="Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat("coastal_fern_pbr", diff_img, arm_img, nor_img, normal_strength=0.58, alpha_cutoff=0.40, double_sided=True, metallic_guard=0.0)


def _splay_steep_fronds(obj: bpy.types.Object) -> None:
    """Tilt upright or inward-arching frond islands radially outward from the rosette crown."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    for comp, _faces in iter_vert_components(bm):
        z_min, z_max = min(v.co.z for v in comp), max(v.co.z for v in comp)
        span_z = z_max - z_min
        if span_z < 0.08: continue
        base = sum((v.co for v in comp if v.co.z <= z_min + span_z * 0.25), mathutils.Vector()) / sum(1 for v in comp if v.co.z <= z_min + span_z * 0.25)
        tip = sum((v.co for v in comp if v.co.z >= z_min + span_z * 0.75), mathutils.Vector()) / sum(1 for v in comp if v.co.z >= z_min + span_z * 0.75)
        dv = tip - base
        pitch = math.atan2(dv.z, max(1e-4, math.hypot(dv.x, dv.y)))
        rad = mathutils.Vector((base.x, base.y, 0.0)) if math.hypot(base.x, base.y) >= 0.02 else mathutils.Vector((dv.x or 1.0, dv.y, 0.0))
        out_dir = rad.normalized()
        inward = dv.x * out_dir.x + dv.y * out_dir.y < -0.02
        if pitch > math.radians(48.0) or (inward and span_z > 0.14):
            extra = max(math.radians(26.0), pitch - math.radians(38.0)) if inward else (pitch - math.radians(38.0))
            rot = mathutils.Matrix.Rotation(min(extra, math.radians(52.0)), 4, mathutils.Vector((-out_dir.y, out_dir.x, 0.0)))
            for v in comp: v.co = base + (rot @ (v.co - base))
        stem = min(comp, key=lambda v: v.co.x * v.co.x + v.co.y * v.co.y).co.copy()
        sdir = mathutils.Vector((stem.x, stem.y, 0.0)) if math.hypot(stem.x, stem.y) >= 0.02 else out_dir
        sdir = sdir.normalized()
        dips = [math.atan2(-v.co.z, (v.co - stem).dot(sdir)) for v in comp if v.co.z < 0.0 and (v.co - stem).dot(sdir) > 0.03]
        if dips:
            up_rot = mathutils.Matrix.Rotation(-min(max(dips), math.radians(34.0)), 4, mathutils.Vector((-sdir.y, sdir.x, 0.0)))
            for v in comp: v.co = stem + (up_rot @ (v.co - stem))
    bm.to_mesh(obj.data); bm.free(); obj.data.update()


def _compose_rosette(parts: list[bpy.types.Object]) -> bpy.types.Object:
    """Recenter each fern variant and arrange into a dense radial rosette cluster."""
    apply_transform_and_unparent(parts)
    by_prefix = {p.name: p for p in parts}
    ordered: list[bpy.types.Object] = []
    for prefix, yaw_deg, radial_off, z_lift, s_xy, s_z, tilt_deg in CLUSTER_LAYOUT:
        obj = next((o for name, o in by_prefix.items() if name.startswith(prefix)), None)
        if obj is None: continue
        bmin, bmax = world_bounds([obj])
        cx, cy, mz, yaw = (bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5, bmin[2], math.radians(yaw_deg)
        xf = mathutils.Matrix.Translation((math.cos(yaw) * radial_off, math.sin(yaw) * radial_off, z_lift)) @ mathutils.Matrix.Rotation(yaw, 4, "Z") @ mathutils.Matrix.Rotation(math.radians(tilt_deg), 4, "Y") @ mathutils.Matrix.Diagonal((s_xy, s_xy, s_z, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -mz))
        obj.data.transform(xf); obj.data.update()
        ordered.append(obj)
    ordered = ordered or parts
    bpy.ops.object.select_all(action="DESELECT")
    for obj in ordered: obj.select_set(True)
    bpy.context.view_layer.objects.active = ordered[0]
    if len(ordered) > 1: bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = joined.data.name = MESH_NAME
    _splay_steep_fronds(joined)
    for poly in joined.data.polygons: poly.use_smooth = True
    return joined


def _normalize_bounds(obj: bpy.types.Object) -> None:
    """Center X/Y at 0, scale into target rosette envelope, and ground minZ at 0."""
    bmin, bmax = world_bounds([obj])
    span_x, span_y, span_z = max(1e-5, bmax[0] - bmin[0]), max(1e-5, bmax[1] - bmin[1]), max(1e-5, bmax[2] - bmin[2])
    scale_xy = 1.46 / max(span_x, span_y)
    scale_z = max(0.56, min(0.76, span_z * scale_xy * 1.12)) / span_z
    cx, cy, mz = (bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5, bmin[2]
    obj.data.transform(mathutils.Matrix.Diagonal((scale_xy, scale_xy, scale_z, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -mz)))
    obj.data.update()
    reground_z0([obj])


def build_coastal_fern(out_dir: str) -> None:
    """Build and export coastal_fern.glb and coastal_fern_lod1.glb."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    src_gltf = os.path.join(SOURCES_DIR, "fern_02", "fern_02_1k.gltf")
    if not os.path.exists(src_gltf): raise FileNotFoundError(f"Missing CC0 source glTF: {src_gltf}")
    bpy.ops.import_scene.gltf(filepath=src_gltf)
    parts = mesh_objs()
    if not parts: raise RuntimeError(f"No mesh objects imported from {src_gltf}")
    fern = _compose_rosette(parts)
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH": bpy.data.objects.remove(o, do_unlink=True)
    raw_tris = tri_count(fern); decimate_part(fern, LOD0_TARGET_TRIS, preserve_uv=True); lod0_tris = tri_count(fern)
    _normalize_bounds(fern); fern.data.materials.clear(); fern.data.materials.append(_build_fern_material())
    bake_ao_cavity_height_vcol(fern, samples=8, attr_name="Col", distance=0.75); soften_vcol(fern, ao_floor=0.78, ao_blend=0.28)
    transfer_dome_normals(fern, center=(0.0, 0.0, 0.18), upward_bias=0.92); drop_unused_images()
    out_path = os.path.join(out_dir, f"{ASSET_NAME}.glb"); export_glb(out_path)
    export_foliage_lod1(out_path, target_tris=250, drop_bark_u_min=None)
    bmin, bmax = world_bounds([fern])
    print(f"COASTAL_FERN STATS: raw_tris={raw_tris} lod0_tris={lod0_tris} widthX={bmax[0] - bmin[0]:.3f} lengthY={bmax[1] - bmin[1]:.3f} heightZ={bmax[2] - bmin[2]:.3f} minZ={bmin[2]:.4f}")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__": build_coastal_fern(_parse_args().out_dir)
