"""Blender 5.3 builder for the Vice Coast Art Deco coastal pavilion (deco_pavilion.glb).

Footprint (Blender Z-up -> glTF Y-up): X in [-3.00, +3.00] (6.00 m), Y in [-2.20, +2.20] (4.40 m),
Z in [0.00, 3.96] (3.96 m, minY = 0.000). 4 stepped fluted Art Deco piers at exact (+/-2.45, +/-1.65)
with wide walkthrough openings (>= 2.7 m clear on all 4 sides), corner cheek-wall curbs, corbel brackets,
two-tier entablature with speed-lines, ziggurat roof crowns, teak louvers, and dark-state lantern at (0,0,2.85).
Exports 3 meshes (pavilion_body, pavilion_trim, pavilion_lantern), 4 ARM-occluded PBR materials.
"""
from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, export_lod1_glb, reground_z0, tri_count, world_bounds,
)
from lib.arm_materials import clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tileable_fbm

CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")
STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
COL_POS = ((-2.45, -1.65), (2.45, -1.65), (2.45, 1.65), (-2.45, 1.65))
PLINTH_Z, SOFFIT_Z, CANOPY_Z, CROWN_Z, LANTERN_Z = 0.140, 2.960, 3.460, 3.960, 2.850


def _build_coral_mat() -> bpy.types.Material:
    """Matte coral-terracotta stone: rough [0.84..0.94], metal 0.0."""
    diff = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 512)
    arm = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_arm_1k.jpg"), "Non-Color", 512)
    nor = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    stone_fbm = tileable_fbm(512, 512, 10, 10, 3, 57)
    rel = np.clip((luma - float(luma.mean())) * 0.22 + stone_fbm * 0.10, -0.05, 0.05)[:, :, None]
    target = hex_rgb_srgb("#d6b29a")[None, None, :]
    neutral = 0.15 * diff + 0.85 * np.repeat(luma[:, :, None], 3, axis=2)
    rgb = np.clip(0.84 * (target + rel) + 0.16 * neutral * (target / np.maximum(neutral.mean((0, 1), keepdims=True), 1e-4)), 0.22, 0.86)
    ao = np.clip(0.78 + (arm[:, :, 0] - float(arm[:, :, 0].min())) * 0.24, 0.76, 1.0)
    rg = np.clip(0.89 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 0.28, 0.84, 0.94)
    return make_arm_pbr_mat(
        "mat_pavilion_coral", pack_jpeg_image("pav_coral_diff", rgb, "sRGB"),
        pack_jpeg_image("pav_coral_arm", np.stack((ao, rg, np.zeros_like(luma)), axis=-1), "Non-Color"),
        pack_rgb_png("pav_coral_nor_gl", clamp_nor_gl(nor, 0.64), "Non-Color", flip_y=True, verify=True), 0.72, zero_emission=True,
    )


def _build_stucco_timber_mat() -> bpy.types.Material:
    """512px atlas: V=[0,0.5] matte cream stucco (r=0.84..0.94); V=[0.5,1] varnished teak (r=0.42..0.54)."""
    s_d = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 512)
    s_a = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 512)
    s_n = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)
    diff_a, arm_a, nor_a = np.empty((512, 512, 3), np.float32), np.empty((512, 512, 3), np.float32), np.empty((256, 256, 3), np.float32)
    luma = 0.2126 * s_d[:, :, 0] + 0.7152 * s_d[:, :, 1] + 0.0722 * s_d[:, :, 2]
    rel = np.clip((luma - float(luma.mean())) * 0.90, -0.07, 0.06)[:, :, None]
    diff_a[:256] = np.clip(hex_rgb_srgb("#e3d4bc")[None, None, :] * 0.98 + rel * 0.58, 0.24, 0.88)[:256]
    s_ao = np.clip(0.80 + (s_a[:256, :, 0] - float(s_a[:, :, 0].min())) * 0.22, 0.78, 1.0)
    s_rg = np.clip(0.89 + (s_a[:256, :, 1] - float(s_a[:, :, 1].mean())) * 0.26, 0.84, 0.94)
    arm_a[:256] = np.stack((s_ao, s_rg, np.zeros((256, 512), np.float32)), axis=-1)
    nor_a[:128] = clamp_nor_gl(s_n[:128], 0.66)
    g_lo, g_hi = tileable_fbm(256, 512, 24, 4, 3, 31), tileable_fbm(256, 512, 64, 8, 2, 79)
    ys = np.linspace(0.0, 1.0, 256, endpoint=False, dtype=np.float32)[:, None]
    wh = np.clip(0.50 + np.sin((ys * 12.0 + g_lo * 2.2) * 2.0 * math.pi) * 0.18 + g_hi * 0.28, 0.0, 1.0)
    c0, c1 = hex_rgb_srgb("#7a4d2c")[None, None, :], hex_rgb_srgb("#b67e4e")[None, None, :]
    diff_a[256:] = np.clip(c0 + (c1 - c0) * wh[:, :, None], 0.18, 0.78)
    arm_a[256:] = np.stack((0.84 + 0.14 * wh, np.clip(0.47 + 0.06 * (0.5 - wh), 0.42, 0.54), np.zeros_like(wh)), axis=-1)
    nor_a[128:] = clamp_nor_gl(height_to_normal(wh[::2, ::2], strength=2.4), 0.70)
    return make_arm_pbr_mat(
        "mat_pavilion_stucco", pack_jpeg_image("pav_stucco_diff", diff_a, "sRGB"),
        pack_rgb_png("pav_stucco_arm", arm_a, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("pav_stucco_nor_gl", nor_a, "Non-Color", flip_y=True, verify=True), 0.68, zero_emission=True,
    )


def _build_trim_mat() -> bpy.types.Material:
    """256px atlas: V=[0,0.5] satin mint-teal (r=0.36..0.46, m=0.06); V=[0.5,1] warm satin trim (r=0.34..0.44, m=0.14)."""
    nt, nb = tileable_fbm(128, 256, 8, 8, 3, 101), tileable_fbm(128, 256, 12, 16, 3, 149)
    diff, arm = np.empty((256, 256, 3), np.float32), np.empty((256, 256, 3), np.float32)
    diff[:128] = np.clip(hex_rgb_srgb("#4ca09a")[None, None, :] + nt[:, :, None] * 0.05, 0.18, 0.84)
    arm[:128] = np.stack((np.clip(0.88 + nt * 0.08, 0.80, 0.98), np.clip(0.41 + nt * 0.08, 0.36, 0.46), np.full_like(nt, 0.06)), axis=-1)
    diff[128:] = np.clip(hex_rgb_srgb("#b28f64")[None, None, :] + nb[:, :, None] * 0.07, 0.22, 0.84)
    arm[128:] = np.stack((np.clip(0.90 + nb * 0.08, 0.82, 0.99), np.clip(0.39 + nb * 0.08, 0.34, 0.44), np.full_like(nb, 0.14)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(np.concatenate((nt[::2, ::2], nb[::2, ::2]), axis=0), 1.0), 0.78)
    return make_arm_pbr_mat(
        "mat_pavilion_trim", pack_jpeg_image("pav_trim_diff", diff, "sRGB", 90),
        pack_rgb_png("pav_trim_arm", arm, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("pav_trim_nor_gl", nor, "Non-Color", flip_y=True, verify=True), 0.44, zero_emission=True,
    )


def _build_lantern_mat() -> bpy.types.Material:
    """128px frosted coastal alabaster glass (r=0.22..0.34, emission_strength=0.0)."""
    f = tileable_fbm(128, 128, 12, 12, 3, 211)
    diff = np.clip(hex_rgb_srgb("#e4d6bd")[None, None, :] + f[:, :, None] * 0.04, 0.25, 0.89)
    arm = np.stack((np.clip(0.88 + f * 0.08, 0.80, 0.98), np.clip(0.28 + f * 0.08, 0.22, 0.34), np.zeros_like(f)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(f, 0.85), 0.82)
    return make_arm_pbr_mat(
        "mat_pavilion_lantern", pack_jpeg_image("pav_lantern_diff", diff, "sRGB", 88),
        pack_rgb_png("pav_lantern_arm", arm, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("pav_lantern_nor_gl", nor, "Non-Color", flip_y=True, verify=True), 0.32, zero_emission=True,
    )


def _oct(hx: float, hy: float, c: float) -> list[tuple[float, float]]:
    ch = max(0.0, min(c, hx * 0.45, hy * 0.45))
    return [(hx - ch, -hy), (hx, -hy + ch), (hx, hy - ch), (hx - ch, hy),
            (-hx + ch, hy), (-hx, hy - ch), (-hx, -hy + ch), (-hx + ch, -hy)]


def _fluted_pier(hw: float, ch: float, fw: float, fd: float) -> list[tuple[float, float]]:
    """Square-chamfered Art Deco pier cross-section with recessed cardinal flutes (24 verts)."""
    h, f, d, g, s1 = hw, hw - ch, hw - fd, fw * 0.5, fw * 1.15
    face = [(-f, h), (-s1, h), (-g, d), (g, d), (s1, h), (f, h)]
    return [p for k in range(4) for p in (
        ((x, -y) if k == 0 else ((y, x) if k == 1 else ((-x, y) if k == 2 else (-y, -x))))
        for x, y in face
    )]


def _uv_face(f: bmesh.types.BMFace, uv, band: str | None, scale: float = 0.45) -> None:
    nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
    for lp in f.loops:
        co = lp.vert.co
        u, v = ((co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y)))
        u, v = u * scale, v * scale
        if band == "lo":
            v = 0.08 + (v % 1.0) * 0.34
        elif band == "hi":
            v = 0.58 + (v % 1.0) * 0.34
        lp[uv].uv = (u, v)


def _add_loft(bm, rings_pts, mat_idx: int, smooth=False, cap_bot=False, cap_top=False, band=None) -> None:
    uv = bm.loops.layers.uv.verify()
    rings = [[bm.verts.new(p) for p in rp] for rp in rings_pts]
    n = len(rings[0])
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.material_index, f.smooth = mat_idx, smooth
            _uv_face(f, uv, band)
    for flag, verts in ((cap_bot, list(reversed(rings[0]))), (cap_top, rings[-1])):
        if flag:
            fc = bm.faces.new(verts)
            fc.material_index, fc.smooth = mat_idx, False
            _uv_face(fc, uv, band)


def _add_box(bm, cx, cy, z0, z1, hx, hy, mat_idx: int, band=None, chamfer=0.0, cap_bot=True, cap_top=True) -> None:
    pts = _oct(hx, hy, chamfer) if chamfer > 0.0 else [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    _add_loft(bm, [[(cx + x, cy + y, z0) for x, y in pts], [(cx + x, cy + y, z1) for x, y in pts]],
              mat_idx, False, cap_bot, cap_top, band)


def _add_ring(bm, ohx, ohy, ihx, ihy, z0, z1, chamfer, mat_idx: int, band=None, inner_chamfer=None) -> None:
    uv = bm.loops.layers.uv.verify()
    ic = chamfer * 0.45 if inner_chamfer is None else inner_chamfer
    op, ip = _oct(ohx, ohy, chamfer), _oct(ihx, ihy, ic)
    ob, ot = [bm.verts.new((x, y, z0)) for x, y in op], [bm.verts.new((x, y, z1)) for x, y in op]
    ib, it = [bm.verts.new((x, y, z0)) for x, y in ip], [bm.verts.new((x, y, z1)) for x, y in ip]
    n = len(op)
    for i in range(n):
        j = (i + 1) % n
        for verts in ((ob[i], ob[j], ot[j], ot[i]), (ib[j], ib[i], it[i], it[j]),
                      (ot[i], ot[j], it[j], it[i]), (ib[i], ib[j], ob[j], ob[i])):
            f = bm.faces.new(verts)
            f.material_index, f.smooth = mat_idx, False
            _uv_face(f, uv, band)


def _circ(cx: float, cy: float, z: float, r: float, segs: int = 12) -> list[tuple[float, float, float]]:
    return [(cx + math.cos(2 * math.pi * i / segs) * r, cy + math.sin(2 * math.pi * i / segs) * r, z) for i in range(segs)]


def _finalize(name: str, bm: bmesh.types.BMesh, mats: list[bpy.types.Material]) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=82)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.70)
    soften_vcol(obj, ao_floor=0.74, ao_blend=0.40, curv_blend=0.30, height_floor=0.40)
    return obj


def _build_body(coral_mat: bpy.types.Material, stucco_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Tier 0: Stepped coral-terracotta terrazzo plinth (exact 6.00 x 4.40 m, z=0.000..0.140).
    _add_box(bm, 0.0, 0.0, 0.000, 0.072, 3.00, 2.20, 0, chamfer=0.28, cap_bot=False)
    _add_loft(bm, [[(x, y, 0.072) for x, y in _oct(2.84, 2.04, 0.24)],
                   [(x, y, PLINTH_Z) for x, y in _oct(2.80, 2.00, 0.22)]], 0, False, cap_top=True)
    # Tier 1: Corner piers at exact (+/-2.45, +/-1.65) + stepped low cheek-wall planter curbs (>=2.72 m clear openings).
    for cx, cy in COL_POS:
        sx, sy = (-1.0 if cx < 0 else 1.0), (-1.0 if cy < 0 else 1.0)
        _add_box(bm, cx, cy, PLINTH_Z, 0.44, 0.29, 0.29, 0, chamfer=0.055, cap_bot=False)
        _add_loft(bm, [[(cx + x, cy + y, 0.44) for x, y in _oct(0.29, 0.29, 0.055)],
                       [(cx + x, cy + y, 0.52) for x, y in _oct(0.255, 0.255, 0.048)]], 0, False, cap_top=True)
        _add_box(bm, cx, cy, 0.52, 0.72, 0.25, 0.25, 1, "lo", chamfer=0.045, cap_bot=False, cap_top=False)
        # Fluted square-chamfered Art Deco pier shaft (0.78..2.66) + corner finial pier (2.96..3.68).
        _add_loft(bm, [[(cx + x, cy + y, z) for x, y in _fluted_pier(hw, 0.036, 0.068, 0.024)] for z, hw in ((0.78, 0.195), (2.66, 0.180))], 1, False, cap_bot=False, cap_top=False, band="lo")
        _add_box(bm, cx, cy, SOFFIT_Z, 3.56, 0.265, 0.265, 1, "lo", chamfer=0.05, cap_bot=False)
        _add_box(bm, cx, cy, 3.56, 3.68, 0.215, 0.215, 0, chamfer=0.04, cap_bot=False)
        # Low open corner cheek-wall planter curb along X (leaves 2.90 m X clear & 2.72 m Y clear).
        _add_box(bm, sx * 1.84, sy * 1.78, PLINTH_Z, 0.40, 0.36, 0.145, 0, cap_bot=False, cap_top=True)
        _add_box(bm, sx * 1.48, sy * 1.78, PLINTH_Z, 0.29, 0.10, 0.135, 0, cap_bot=False, cap_top=True)
        # Stepped Art Deco corner corbel brackets anchored into pier core along X & Y toward openings.
        for dx, dy in ((-sx, 0.0), (0.0, -sy)):
            for reach, zb in ((0.28, 2.48), (0.42, 2.66), (0.56, 2.82)):
                hx, hy = ((reach * 0.5, 0.125) if dx else (0.125, reach * 0.5))
                ox, oy = (dx * (0.10 + reach * 0.5) if dx else 0.0), (dy * (0.10 + reach * 0.5) if dy else 0.0)
                _add_box(bm, cx + ox, cy + oy, zb, SOFFIT_Z + 0.02, hx, hy, 1, "lo", cap_bot=True, cap_top=False)
    # Tier 3: Deeper two-tier overhanging entablature + recessed coral frieze + eyebrow canopy.
    _add_ring(bm, 2.66, 1.86, 2.22, 1.42, SOFFIT_Z, 3.16, 0.20, 1, "lo")
    _add_ring(bm, 2.70, 1.90, 2.20, 1.40, 3.16, 3.31, 0.21, 0)
    _add_ring(bm, 2.98, 2.18, 2.16, 1.36, 3.31, CANOPY_Z, 0.27, 1, "lo")
    _add_ring(bm, 2.86, 2.06, 2.20, 1.40, CANOPY_Z, 3.55, 0.23, 0)
    # Tier 4: Prominent stepped ziggurat Art Deco roof crowns (strictly receding front-to-back).
    for sy in (-1.0, 1.0):
        _add_box(bm, 0.0, sy * 1.90, 3.55, 3.69, 1.72, 0.145, 1, "lo", 0.04, cap_bot=False)
        _add_box(bm, 0.0, sy * 1.89, 3.69, 3.83, 1.14, 0.125, 0, None, cap_bot=False)
        _add_box(bm, 0.0, sy * 1.88, 3.83, 3.94, 0.56, 0.105, 1, "lo", cap_bot=False)
    for sx in (-1.0, 1.0):
        _add_box(bm, sx * 2.68, 0.0, 3.55, 3.67, 0.145, 1.08, 1, "lo", cap_bot=False)
        _add_box(bm, sx * 2.67, 0.0, 3.67, 3.80, 0.120, 0.62, 0, None, cap_bot=False)
    # Tier 5: Sealed teak/cedar pergola beams (7 wide rhythmic coastal rafters) + purlins + lantern tie-beam.
    for i in range(7):
        _add_box(bm, -1.86 + i * 0.62, 0.0, 3.19, 3.35, 0.088, 1.44, 1, "hi")
    for ry in (-0.70, 0.70):
        _add_box(bm, 0.0, ry, 3.33, 3.42, 2.24, 0.042, 1, "hi")
    _add_box(bm, 0.0, 0.0, 3.18, 3.33, 0.58, 0.080, 1, "hi")
    return _finalize("pavilion_body", bm, [coral_mat, stucco_mat])


def _build_trim(trim_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Terrazzo floor inlaid satin mint-teal seam borders & connected edge-to-edge cross (flush +0.007 m).
    for sy in (-1.0, 1.0): _add_box(bm, 0.0, sy * 1.38, PLINTH_Z, PLINTH_Z + 0.007, 2.24, 0.028, 0, "lo", cap_bot=False)
    for sx in (-1.0, 1.0): _add_box(bm, sx * 2.22, 0.0, PLINTH_Z, PLINTH_Z + 0.007, 0.028, 1.40, 0, "lo", cap_bot=False)
    _add_box(bm, 0.0, 0.0, PLINTH_Z, PLINTH_Z + 0.007, 2.22, 0.018, 0, "lo", cap_bot=False)
    _add_box(bm, 0.0, 0.0, PLINTH_Z, PLINTH_Z + 0.007, 0.018, 1.38, 0, "lo", cap_bot=False)
    # Columns: bronze pedestal collars, vertical inlay ribs, dual neck bands, flared capitals & finial caps.
    for cx, cy in COL_POS:
        sx, sy = (-1.0 if cx < 0 else 1.0), (-1.0 if cy < 0 else 1.0)
        _add_loft(bm, [[(cx + x, cy + y, 0.72) for x, y in _oct(0.268, 0.268, 0.05)], [(cx + x, cy + y, 0.78) for x, y in _oct(0.222, 0.222, 0.042)]], 0, False, True, True, "hi")
        _add_box(bm, cx + sx * 0.175, cy + sy * 0.175, 0.80, 2.64, 0.022, 0.022, 0, "hi", cap_bot=False, cap_top=False)
        for za, zb, hw in ((2.66, 2.71, 0.222), (2.76, 2.81, 0.246)): _add_box(bm, cx, cy, za, zb, hw, hw, 0, "hi", chamfer=0.042)
        _add_loft(bm, [[(cx + x, cy + y, 2.81) for x, y in _oct(0.218, 0.218, 0.04)], [(cx + x, cy + y, 2.90) for x, y in _oct(0.275, 0.275, 0.05)], [(cx + x, cy + y, SOFFIT_Z) for x, y in _oct(0.285, 0.285, 0.052)]], 0, False, True, True, "hi")
        for zb, zt, hw in ((3.68, 3.74, 0.165), (3.74, 3.79, 0.095)): _add_box(bm, cx, cy, zb, zt, hw, hw, 0, "hi", cap_bot=False)
        for sx_c, zb, zt, hx, hy, bd in ((1.84, 0.40, 0.445, 0.375, 0.160, "lo"), (1.84, 0.355, 0.382, 0.368, 0.152, "hi"), (1.48, 0.29, 0.330, 0.115, 0.148, "lo")): _add_box(bm, sx * sx_c, sy * 1.78, zb, zt, hx, hy, 0, bd)
        for dx, dy in ((-sx, 0.0), (0.0, -sy)):
            for i, (reach, zb) in enumerate(((0.28, 2.456), (0.42, 2.636), (0.56, 2.796))):
                hx, hy = ((reach * 0.5 + 0.012, 0.136) if dx else (0.136, reach * 0.5 + 0.012))
                ox, oy = (dx * (0.10 + reach * 0.5) if dx else 0.0), (dy * (0.10 + reach * 0.5) if dy else 0.0)
                _add_box(bm, cx + ox, cy + oy, zb, zb + 0.026, hx, hy, 0, "hi" if i == 1 else "lo")
    # Two-tier entablature mint-teal speed-lines & bronze reveal bands.
    for ohx, ohy, ihx, ihy, z0, z1, ch, bd in (
        (2.725, 1.925, 2.69, 1.89, 3.19, 3.225, 0.22, "lo"), (2.725, 1.925, 2.69, 1.89, 3.255, 3.285, 0.22, "lo"),
        (3.005, 2.205, 2.96, 2.16, 3.33, 3.375, 0.28, "lo"), (3.005, 2.205, 2.96, 2.16, 3.405, 3.442, 0.28, "lo"),
        (2.885, 2.085, 2.84, 2.04, 3.49, 3.528, 0.24, "hi"),
    ): _add_ring(bm, ohx, ohy, ihx, ihy, z0, z1, ch, 0, bd, inner_chamfer=ch)
    # Ziggurat crown flush cornice trim, pinnacle bronze cap & vertical Art Deco sunburst fins.
    for sy in (-1.0, 1.0):
        _add_box(bm, 0.0, sy * 1.90, 3.635, 3.672, 1.70, 0.160, 0, "lo")
        _add_box(bm, 0.0, sy * 1.89, 3.775, 3.812, 1.12, 0.140, 0, "lo")
        _add_box(bm, 0.0, sy * 1.88, 3.94, CROWN_Z, 0.585, 0.122, 0, "hi")
        for fx, fz1, fw in ((0.0, 3.96, 0.046), (-0.17, 3.92, 0.032), (0.17, 3.92, 0.032)):
            _add_box(bm, fx, sy * 2.015, 3.64, fz1, fw, 0.028, 0, "hi", cap_bot=False)
    for sx in (-1.0, 1.0):
        _add_box(bm, sx * 2.68, 0.0, 3.615, 3.652, 0.160, 1.06, 0, "lo")
        _add_box(bm, sx * 2.67, 0.0, 3.79, 3.825, 0.138, 0.64, 0, "hi")
        _add_box(bm, sx * 2.805, 0.0, 3.60, 3.86, 0.028, 0.044, 0, "hi", cap_bot=False)
    # Bronze pendant lantern rose, stem, stepped Deco hood, bottom finial, hoop & 4 curved cage ribs.
    _add_loft(bm, [_circ(0, 0, 3.19, 0.095, 10), _circ(0, 0, 3.15, 0.072, 10)], 0, True, True, True, "hi")
    _add_loft(bm, [_circ(0, 0, 3.04, 0.018, 10), _circ(0, 0, 3.15, 0.018, 10)], 0, True, False, False, "hi")
    _add_loft(bm, [_circ(0, 0, 3.04, 0.060, 10), _circ(0, 0, 3.005, 0.132, 10), _circ(0, 0, 2.97, 0.156, 10)], 0, True, True, True, "hi")
    _add_loft(bm, [_circ(0, 0, 2.64, 0.012, 10), _circ(0, 0, 2.68, 0.042, 10), _circ(0, 0, 2.72, 0.072, 10)], 0, True, True, True, "hi")
    _add_loft(bm, [_circ(0, 0, LANTERN_Z - 0.015, 0.178, 12), _circ(0, 0, LANTERN_Z + 0.015, 0.178, 12)], 0, True, False, False, "hi")
    for k in range(4):
        ang = k * (math.pi * 0.5) + math.pi * 0.25
        ca, sa = math.cos(ang), math.sin(ang)
        tx, ty = -sa * 0.011, ca * 0.011
        prof = [[(ca * (0.178 * math.cos(phi) + dr) + tx * dt, sa * (0.178 * math.cos(phi) + dr) + ty * dt,
                  LANTERN_Z + 0.175 * math.sin(phi)) for dr, dt in ((-0.009, -1), (0.009, -1), (0.009, 1), (-0.009, 1))]
                for phi in (-math.pi * 0.42 + s * (math.pi * 0.84 / 4.0) for s in range(5))]
        _add_loft(bm, prof, 0, False, True, True, "hi")
    return _finalize("pavilion_trim", bm, [trim_mat])


def _build_lantern(lantern_mat: bpy.types.Material) -> bpy.types.Object:
    bm, segs, rings = bmesh.new(), 12, 8
    uv = bm.loops.layers.uv.verify()
    rows = [[bm.verts.new((math.cos(2 * math.pi * s / segs) * max(0.015, 0.152 * math.cos(-math.pi * 0.48 + r / rings * math.pi * 0.96)),
                           math.sin(2 * math.pi * s / segs) * max(0.015, 0.152 * math.cos(-math.pi * 0.48 + r / rings * math.pi * 0.96)),
                           LANTERN_Z + 0.156 * math.sin(-math.pi * 0.48 + r / rings * math.pi * 0.96)))
             for s in range(segs)] for r in range(rings + 1)]
    for r in range(rings):
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((rows[r][s], rows[r][sn], rows[r + 1][sn], rows[r + 1][s]))
            f.material_index, f.smooth = 0, True
            for lp, uv_pt in zip(f.loops, ((s / segs, r / rings), (sn / segs, r / rings), (sn / segs, (r + 1) / rings), (s / segs, (r + 1) / rings))):
                lp[uv].uv = uv_pt
    for cap_v, vc in ((list(reversed(rows[0])), 0.0), (rows[-1], 1.0)):
        fc = bm.faces.new(cap_v)
        fc.material_index, fc.smooth = 0, False
        for lp in fc.loops: lp[uv].uv = (0.5, vc)
    return _finalize("pavilion_lantern", bm, [lantern_mat])


def build_deco_pavilion(out_dir: str) -> None:
    """Build and export ``<out_dir>/deco_pavilion.glb``."""
    clear_scene()
    body = _build_body(_build_coral_mat(), _build_stucco_timber_mat())
    trim = _build_trim(_build_trim_mat())
    lantern = _build_lantern(_build_lantern_mat())
    objs = [body, trim, lantern]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "deco_pavilion.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    lod1_path = export_lod1_glb(out_path, ratio=0.35, min_tris=80)
    if lod1_path and os.path.exists(lod1_path):
        import json, re, struct
        b = open(lod1_path, "rb").read()
        jl = struct.unpack_from("<I", b, 12)[0]
        j = json.loads(b[20 : 20 + jl].decode("utf-8"))
        for k in ("nodes", "meshes"):
            for it in j.get(k, ()):
                if "name" in it: it["name"] = re.sub(r"\.\d{3}$", "", it["name"])
        jb = json.dumps(j, separators=(",", ":")).encode("utf-8")
        jb += b" " * ((4 - len(jb) % 4) % 4)
        rest = b[20 + jl :]
        open(lod1_path, "wb").write(struct.pack("<III", 0x46546C67, 2, 20 + len(jb) + len(rest)) + struct.pack("<II", len(jb), 0x4E4F534A) + jb + rest)
    bmin, bmax = world_bounds(objs)
    print(f"DECO_PAVILION | objs={[o.name for o in objs]} | mats={len(bpy.data.materials)} | "
          f"tris={sum(tri_count(o) for o in objs)} (body={tri_count(body)}, trim={tri_count(trim)}, lantern={tri_count(lantern)}) | "
          f"dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | bytes={os.path.getsize(out_path):,}")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build deco_pavilion.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_deco_pavilion(os.path.abspath(_parse_args().out_dir))
