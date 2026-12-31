"""Blender 5.3 builder for terraced limestone planter wall (deco_planter_wall.glb)."""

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

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_bevel_and_weighted_normals, apply_box_uv,
    bake_ao_cavity_height_vcol, clear_scene, drop_unused_images, export_glb,
    export_lod1_glb, reground_z0, transfer_dome_normals, tri_count, world_bounds,
)
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, pack_rgba_png, tileable_fbm

FRONT_H, REAR_H, MAX_TRIS = 0.72, 1.00, 1800
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")


def _build_limestone_mat() -> bpy.types.Material:
    """Ashlar cream limestone (#c8bca6) from CC0 coral_fort_wall_01 with crisp mortar courses."""
    sz = 512
    cd = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", sz)
    ca = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_arm_1k.jpg"), "Non-Color", sz)
    cn = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)

    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    rows, cols = 4.0, 2.0
    row_id = np.floor(yy * rows / sz)
    y_in = (yy * rows / sz) - row_id
    x_scaled = xx * cols / sz + (row_id % 2.0) * 0.5
    col_id = np.floor(x_scaled) % cols
    x_in = x_scaled - np.floor(x_scaled)

    jit = tileable_fbm(sz, sz, 10, 10, 2, 31) * 0.014
    dy = np.minimum(y_in, 1.0 - y_in) + jit * 0.5
    dx = np.minimum(x_in, 1.0 - x_in) + jit
    mortar = np.maximum(np.clip(1.0 - (dy - 0.022) / 0.020, 0.0, 1.0), np.clip(1.0 - (dx - 0.014) / 0.014, 0.0, 1.0))

    cell_hash = np.sin(row_id * 12.9898 + col_id * 78.233) * 43758.5453
    blk_var = (cell_hash - np.floor(cell_hash)) - 0.5
    luma = 0.2126 * cd[:, :, 0] + 0.7152 * cd[:, :, 1] + 0.0722 * cd[:, :, 2]
    rel = np.clip((luma - float(luma.mean())) * 0.60, -0.09, 0.07)

    stone = hex_rgb_srgb("#c8bca6")[None, None, :] * (1.0 + blk_var[:, :, None] * 0.09 + rel[:, :, None] * 0.85)
    diff = clamp_dielectric_srgb(stone * (1.0 - mortar[:, :, None]) + hex_rgb_srgb("#8c8170")[None, None, :] * mortar[:, :, None])
    ao = np.clip(0.76 + (ca[:, :, 0] - float(ca[:, :, 0].min())) * 0.24 - mortar * 0.28, 0.48, 1.0)
    rough = np.clip(0.86 + (ca[:, :, 1] - float(ca[:, :, 1].mean())) * 0.22 + mortar * 0.08, 0.78, 0.96)
    arm = np.stack((ao, rough, np.zeros_like(ao)), axis=-1)

    nor_m = height_to_normal(1.0 - mortar[::2, ::2] * 0.85, strength=3.2)
    nor = clamp_nor_gl(np.stack((
        np.clip(cn[:, :, 0] * 0.55 + nor_m[:, :, 0] * 0.45, 0.0, 1.0),
        np.clip(cn[:, :, 1] * 0.55 + nor_m[:, :, 1] * 0.45, 0.0, 1.0),
        np.maximum(cn[:, :, 2], nor_m[:, :, 2]),
    ), axis=-1), min_z=0.64)
    return make_arm_pbr_mat(
        "mat_planter_limestone",
        pack_rgb_png("planter_limestone_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("planter_limestone_arm", arm[::2, ::2], "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("planter_limestone_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.92, metallic_guard=0.0, zero_emission=True,
    )


def _build_soil_mat() -> bpy.types.Material:
    """Rich dark coastal mulch & pebble soil bed."""
    sz = 256
    f_macro, f_fine = tileable_fbm(sz, sz, 6, 6, 3, 73), tileable_fbm(sz, sz, 22, 22, 2, 139)
    pebble = np.clip((f_fine - 0.14) * 5.2, 0.0, 1.0)
    t = np.clip(0.5 + f_macro * 1.4, 0.0, 1.0)[:, :, None]
    rgb = hex_rgb_srgb("#3b3026")[None, None, :] * (1.0 - t) + hex_rgb_srgb("#5a4634")[None, None, :] * t
    rgb = clamp_dielectric_srgb(rgb * (1.0 - pebble[:, :, None] * 0.65) + hex_rgb_srgb("#a08e76")[None, None, :] * (pebble[:, :, None] * 0.65))
    arm = np.stack((np.clip(0.62 + t[:, :, 0] * 0.28 + pebble * 0.10, 0.50, 0.96), np.clip(0.92 - pebble * 0.10 + f_macro * 0.05, 0.80, 0.98), np.zeros((sz, sz), np.float32)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(0.5 + f_macro * 0.8 + pebble * 0.5, 2.2), min_z=0.66)
    return make_arm_pbr_mat(
        "mat_planter_soil",
        pack_rgb_png("planter_soil_diff", rgb, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("planter_soil_arm", arm, "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("planter_soil_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.95, metallic_guard=0.0, zero_emission=True,
    )


def _paint_monstera(u: np.ndarray, v: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    dx, dy = (u - 0.5) * 2.0, (v - 0.52) * 2.0
    stem = (np.abs(dx) < 0.045) & (v < 0.24)
    r_env = np.hypot(dx / np.clip(0.92 - 0.34 * dy, 0.22, 1.05), (dy - 0.08 * np.abs(dx)) / 0.88)
    body = (r_env < 0.92) & (~((dy < -0.52) & (np.abs(dx) < (-0.42 - dy) * 0.55)))
    slits = np.zeros_like(body)
    for sv, ang, w_s in ((0.06, 0.32, 0.048), (0.34, 0.42, 0.046), (0.62, 0.48, 0.040), (-0.22, 0.20, 0.046)):
        for sg in (-1.0, 1.0):
            px = dx * sg
            slits |= (px > 0.20) & (np.abs((dy - sv) - px * ang) < w_s)
    vein = np.exp(-((np.abs(dx)) / 0.05) ** 2) * (dy > -0.65)
    side_v = np.exp(-((np.sin((dy - np.abs(dx) * 0.38) * 18.0)) ** 2) * 6.0) * 0.45
    return ((body & (~slits)) | stem).astype(np.float32), np.clip(vein * 0.85 + side_v * 0.35 + (1.0 - r_env) * 0.25, 0.0, 1.0), np.clip(0.45 + dy * 0.42 + np.abs(dx) * 0.15, 0.0, 1.0)


def _paint_paddle(u: np.ndarray, v: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    dx, dy = (u - 0.5) * 2.0, v
    stem = (np.abs(dx) < 0.045) & (dy < 0.26)
    t = np.clip((dy - 0.14) / 0.82, 0.0, 1.0)
    half_w = 0.72 * np.sin(np.pi * np.power(t, 0.72)) * (0.94 + 0.06 * np.sin(dy * 24.0))
    body = (dy >= 0.14) & (dy <= 0.96) & (np.abs(dx) < half_w)
    tear = ((dx > 0.26) & (np.abs(dy - 0.56 - (dx - 0.26) * 0.16) < 0.015)) | ((dx < -0.28) & (np.abs(dy - 0.70 + (dx + 0.28) * 0.14) < 0.014))
    rib = np.exp(-(dx / 0.055) ** 2)
    pleat = (np.sin((dy - np.abs(dx) * 0.12) * 52.0) * 0.5 + 0.5) * 0.38
    return ((body & (~tear)) | stem).astype(np.float32), np.clip(rib * 0.85 + pleat * (1.0 - rib * 0.5), 0.0, 1.0), np.clip(dy * 0.75 + np.abs(dx) * 0.25, 0.0, 1.0)


def _paint_fan_palm(u: np.ndarray, v: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    dx, dy = (u - 0.5) * 2.0, v - 0.18
    r, ang = np.hypot(dx, dy), np.arctan2(dy, dx) - math.pi * 0.5
    stem = (np.abs(dx) < 0.036) & (v < 0.26)
    mask, hmap = stem.astype(np.float32), stem.astype(np.float32) * 0.8
    for i in range(15):
        frac = (i - 7.0) / 7.0
        reach = 0.78 - 0.16 * abs(frac) + 0.04 * math.sin(i * 3.1)
        d_a = np.abs(ang - frac * 1.38)
        half_a = 0.088 * np.power(np.clip(1.0 - r / reach, 0.0, 1.0), 0.55)
        spike = (dy > -0.05) & (r > 0.04) & (r < reach) & (d_a < half_a)
        mask = np.where(spike, 1.0, mask)
        hmap = np.where(spike, np.maximum(hmap, np.clip(1.0 - d_a / np.maximum(1e-4, half_a), 0.0, 1.0) * 0.85), hmap)
    return mask, hmap, np.clip(r * 1.15, 0.0, 1.0)


def _paint_seagrape(u: np.ndarray, v: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    leaves = ((0.50, 0.64, 0.26, 0.24, 0.15), (0.28, 0.48, 0.23, 0.21, -0.40), (0.72, 0.50, 0.23, 0.22, 0.42),
              (0.36, 0.28, 0.21, 0.19, -0.25), (0.64, 0.28, 0.21, 0.20, 0.30), (0.50, 0.40, 0.22, 0.20, 0.0))
    mask, hmap, tone = np.zeros_like(u), np.zeros_like(u), np.zeros_like(u)
    for idx, (cx, cy, rx, ry, rot) in enumerate(leaves):
        cs, sn = math.cos(rot), math.sin(rot)
        px, py = (u - cx) * cs - (v - cy) * sn, (u - cx) * sn + (v - cy) * cs
        rr = np.hypot(px / rx, py / ry)
        ins = rr < 1.0
        mask = np.where(ins, 1.0, mask)
        hmap = np.where(ins, np.clip(np.exp(-(px / (rx * 0.14)) ** 2) * 0.5 + (1.0 - rr) * 0.45, 0.0, 1.0), hmap)
        tone = np.where(ins, 0.25 + idx * 0.13 + (1.0 - rr) * 0.22, tone)
    return mask, hmap, np.clip(tone, 0.0, 1.0)


def _build_foliage_mat() -> bpy.types.Material:
    """512x512 RGBA 4-quadrant tropical foliage atlas with deep-to-lime greens & hard ARM occlusion."""
    sz, half = 512, 256
    yy, xx = np.mgrid[0:half, 0:half].astype(np.float32)
    u, v = (xx + 0.5) / half, 1.0 - (yy + 0.5) / half
    alpha, hmap, tone = np.zeros((sz, sz), np.float32), np.zeros((sz, sz), np.float32), np.zeros((sz, sz), np.float32)
    for (r0, c0), fn in (((0, 0), _paint_monstera), ((0, half), _paint_paddle), ((half, 0), _paint_fan_palm), ((half, half), _paint_seagrape)):
        m, h, t = fn(u, v)
        alpha[r0 : r0 + half, c0 : c0 + half], hmap[r0 : r0 + half, c0 : c0 + half], tone[r0 : r0 + half, c0 : c0 + half] = m, h, t

    fbm = tileable_fbm(sz, sz, 10, 10, 3, 211)
    c_deep, c_mid, c_lime = hex_rgb_srgb("#266836")[None, None, :], hex_rgb_srgb("#368a44")[None, None, :], hex_rgb_srgb("#68b84c")[None, None, :]
    t3 = np.clip(tone + fbm * 0.22, 0.0, 1.0)[:, :, None]
    rgb = np.where(t3 < 0.50, c_deep + (c_mid - c_deep) * (t3 / 0.50), c_mid + (c_lime - c_mid) * ((t3 - 0.50) / 0.50)) * (0.90 + 0.22 * hmap[:, :, None])
    rgb = clamp_dielectric_srgb(np.where(alpha[:, :, None] > 0.1, rgb, c_deep * 0.45 + c_mid * 0.55))
    rgba = np.concatenate((rgb, alpha[:, :, None]), axis=-1)
    arm = np.stack((np.clip(0.58 + 0.24 * hmap + 0.18 * tone, 0.55, 1.0), np.clip(0.54 - 0.12 * hmap + fbm * 0.08, 0.42, 0.56), np.zeros((sz, sz), np.float32)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(hmap * alpha, strength=1.7), min_z=0.66)
    return make_arm_pbr_mat(
        "mat_planter_foliage",
        pack_rgba_png("planter_foliage_diff", rgba, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("planter_foliage_arm", arm[::2, ::2], "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("planter_foliage_nor_gl", nor[::2, ::2], "Non-Color", flip_y=False, verify=True),
        normal_strength=0.45, ext="CLIP", alpha_cutoff=0.42, specular=0.45,
        double_sided=True, metallic_guard=0.0, zero_emission=True,
    )


def _add_box_mat(bm: bmesh.types.BMesh, center, size, mat_idx: int) -> None:
    xf = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((*size, 1.0))
    vs = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    for f in {f for v in vs for f in v.link_faces}:
        if all(v in vs for v in f.verts):
            f.material_index, f.smooth = mat_idx, False


def _build_planter_wall(limestone_mat: bpy.types.Material, soil_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Lower front terrace (+X side, top z=0.72) & upper rear terrace (-X side, top z=1.00)
    for cx, cz, sz_h, top_z, cop_h, lip_x in ((0.28, 0.42, 0.56, FRONT_H, 0.09, 0.54), (-0.30, 0.55, 0.82, REAR_H, 0.10, -0.55)):
        _add_box_mat(bm, (cx, 0.0, 0.07), (0.64, 7.98, 0.14), 0)
        _add_box_mat(bm, (cx, 0.0, cz), (0.58, 7.92, sz_h), 0)
        _add_box_mat(bm, (lip_x, 0.0, top_z), (0.14, 8.00, cop_h), 0)
        for yp in (-3.92, 0.0, 3.92):
            _add_box_mat(bm, (cx, yp, cz + 0.01), (0.62, 0.24, sz_h + 0.06), 0)
            _add_box_mat(bm, (cx, yp, top_z + cop_h * 0.5), (0.68, 0.30, cop_h), 0)
        _add_box_mat(bm, (cx - (0.03 if cx > 0 else -0.02), 0.0, top_z - 0.05), (0.46, 7.66, 0.08), 1)
    _add_box_mat(bm, (-0.01, 0.0, REAR_H - 0.04), (0.12, 8.00, 0.08), 0)
    for sy in (-1.0, 1.0):
        _add_box_mat(bm, (0.0, sy * 3.94, 0.38), (1.16, 0.12, 0.72), 0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=0.68)
    me = bpy.data.meshes.new("planter_wall")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("planter_wall", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(limestone_mat)
    obj.data.materials.append(soil_mat)
    apply_bevel_and_weighted_normals(obj, width=0.014, segments=1, angle_deg=42.0, weight=70)
    bake_ao_cavity_height_vcol(obj, samples=10, attr_name="Col", distance=0.6)
    soften_vcol(obj, ao_floor=0.72, ao_blend=0.40, curv_blend=0.28, height_floor=0.44)
    return obj


def _add_leaf_card(bm: bmesh.types.BMesh, uv_layer, base, yaw, pitch_deg, length, width, droop, fold, quad_idx: int) -> None:
    fwd = mathutils.Vector((math.cos(yaw), math.sin(yaw), 0.0))
    side = mathutils.Vector((-math.sin(yaw), math.cos(yaw), 0.0))
    up = mathutils.Vector((0.0, 0.0, 1.0))
    p_rad = math.radians(pitch_deg)
    u0, v0 = (quad_idx % 2) * 0.5 + 0.012, (1 - quad_idx // 2) * 0.5 + 0.012
    us, vs = (u0, u0 + 0.238, u0 + 0.476), (v0, v0 + 0.238, v0 + 0.476)
    grid = []
    for t in (0.0, 0.5, 1.0):
        ang = p_rad - droop * (t ** 1.3)
        c = base + fwd * (math.cos(ang) * length * t) + up * (math.sin(ang) * length * t)
        # Keep foliage strictly tucked inside planter widthX <= 1.62m and lengthZ <= 8.20m
        c.x = max(-0.74, min(0.74, c.x))
        c.y = max(-4.04, min(4.04, c.y))
        n_up = up * math.cos(ang) - fwd * math.sin(ang)
        grid.append([bm.verts.new(mathutils.Vector((max(-0.76, min(0.76, p.x)), max(-4.08, min(4.08, p.y)), max(0.35, p.z))))
                     for sgn, zf in ((-1.0, -fold), (0.0, fold * 0.3), (1.0, -fold))
                     for p in (c + side * (sgn * width * 0.5) + n_up * (zf * width),)])
    for si in range(2):
        for wi in range(2):
            f = bm.faces.new((grid[si][wi], grid[si][wi + 1], grid[si + 1][wi + 1], grid[si + 1][wi]))
            f.smooth = True
            for lp, uv_c in zip(f.loops, ((us[wi], vs[si]), (us[wi + 1], vs[si]), (us[wi + 1], vs[si + 1]), (us[wi], vs[si + 1]))):
                lp[uv_layer].uv = uv_c


def _build_foliage(foliage_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    rng = np.random.default_rng(507)

    # Rear terrace: tall upright bird-of-paradise paddle blades (top ~2.12m) & lush fan palms
    for idx, y0 in enumerate(np.linspace(-3.30, 3.30, 8)):
        bx = -0.25 + float(rng.uniform(-0.07, 0.07))
        for j in range(3):
            yaw = (j / 3.0) * math.tau + float(rng.uniform(-0.45, 0.45)) + idx * 0.37
            _add_leaf_card(bm, uv, mathutils.Vector((bx, float(y0) + float(rng.uniform(-0.18, 0.18)), REAR_H - 0.03)),
                           yaw, float(rng.uniform(52.0, 78.0)), float(rng.uniform(0.92, 1.24)), float(rng.uniform(0.54, 0.72)),
                           float(rng.uniform(0.28, 0.56)), 0.14, 1)
        for j in range(3):
            yaw = (j / 3.0) * math.tau + 0.55 + float(rng.uniform(-0.35, 0.35))
            _add_leaf_card(bm, uv, mathutils.Vector((bx + 0.05, float(y0) + float(rng.uniform(-0.20, 0.20)), REAR_H - 0.04)),
                           yaw, float(rng.uniform(30.0, 56.0)), float(rng.uniform(0.76, 1.00)), float(rng.uniform(0.78, 0.96)),
                           float(rng.uniform(0.32, 0.52)), 0.12, 2)

    # Front terrace: rich lush monstera fenestrated leaves & low sea-grape skirt
    for idx, y0 in enumerate(np.linspace(-3.40, 3.40, 10)):
        bx = 0.22 + float(rng.uniform(-0.07, 0.07))
        for j in range(4):
            yaw = (j / 4.0) * math.tau + float(rng.uniform(-0.40, 0.40)) + idx * 0.25
            _add_leaf_card(bm, uv, mathutils.Vector((bx, float(y0) + float(rng.uniform(-0.20, 0.20)), FRONT_H - 0.03)),
                           yaw, float(rng.uniform(22.0, 54.0)), float(rng.uniform(0.62, 0.86)), float(rng.uniform(0.66, 0.86)),
                           float(rng.uniform(0.36, 0.64)), 0.14, 0 if j % 2 == 0 else 3)
        if idx % 2 == 0:
            _add_leaf_card(bm, uv, mathutils.Vector((bx + 0.06, float(y0), FRONT_H - 0.02)),
                           float(rng.uniform(-0.8, 0.8)), 40.0, 0.78, 0.78, 0.44, 0.13, 2)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("planter_foliage")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("planter_foliage", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(foliage_mat)
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.8)
    soften_vcol(obj, ao_floor=0.70, ao_blend=0.35, curv_blend=0.20, height_floor=0.45)
    transfer_dome_normals(obj, center=(0.0, 0.0, 0.65), upward_bias=1.15)
    return obj


def build_deco_planter_wall(out_dir: str) -> None:
    """Build and export ``deco_planter_wall.glb`` and ``deco_planter_wall_lod1.glb``."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    wall = _build_planter_wall(_build_limestone_mat(), _build_soil_mat())
    foliage = _build_foliage(_build_foliage_mat())
    objs = [wall, foliage]
    reground_z0(objs)
    total_tris = sum(tri_count(o) for o in objs)
    assert total_tris <= MAX_TRIS, f"deco_planter_wall tris={total_tris} > {MAX_TRIS}"
    drop_unused_images()
    out_path = os.path.join(out_dir, "deco_planter_wall.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    export_lod1_glb(out_path, ratio=0.40, min_tris=100)
    bmin, bmax = world_bounds(objs)
    print(
        f"DECO_PLANTER_WALL | tris={total_tris} (wall={tri_count(wall)}, foliage={tri_count(foliage)}) | "
        f"mats={len(bpy.data.materials)} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | "
        f"minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build deco_planter_wall.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_deco_planter_wall(os.path.abspath(_parse_args().out_dir))
