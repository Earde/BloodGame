"""Blender 5.3 builder for the retro Art Deco Vice Fuel dispenser (fuel_pump.glb).

Exports 3 meshes (`fuel_pump_body`, `fuel_pump_trim`, `fuel_pump_display`), <= 2,600 tris,
<= 4 materials, <= 1.2 MB GLB with packed <= 512px JPEG PBR + hard ARM occlusion.
Orientation: Blender Z-up -> glTF Y-up (minZ=0.0, h=1.78m, displays +/-X, hose/nozzle +Y).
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

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, apply_box_uv, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, reground_z0, rounded_rect_pts, tri_count, world_bounds,
)
from lib.texture_utils import height_to_normal, hex_rgb_srgb, tileable_fbm

TARGET_H, MAX_TRIS, MAX_BYTES = 1.78, 2600, 1_200_000
MAT_ENAMEL, MAT_RUBBER = 0, 1
_SEGS = {"0": "abcdef", "7": "abc", "8": "abcdefg"}


def _fill_rect(img: np.ndarray, x0: float, y0: float, x1: float, y1: float, col: np.ndarray) -> None:
    h, w = img.shape[:2]
    ix0, ix1 = max(0, int(round(x0 * w))), min(w, int(round(x1 * w)))
    iy0, iy1 = max(0, int(round(y0 * h))), min(h, int(round(y1 * h)))
    if ix1 > ix0 and iy1 > iy0:
        img[iy0:iy1, ix0:ix1] = col


def _rrect_mask(h: int, w: int, x0: float, y0: float, x1: float, y1: float, r: float) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    px, py = (xx + 0.5) / w, (yy + 0.5) / h
    cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
    hx, hy = max(1e-4, 0.5 * (x1 - x0) - r), max(1e-4, 0.5 * (y1 - y0) - r)
    dx, dy = np.maximum(np.abs(px - cx) - hx, 0.0), np.maximum(np.abs(py - cy) - hy, 0.0)
    return dx * dx + dy * dy <= r * r


def _draw_7seg(img, ch: str, x0: float, y0: float, cw: float, hh: float, t: float, col, dim=None) -> None:
    act, g = _SEGS.get(ch, ""), t * 0.32
    boxes = {
        "a": (x0 + g, y0 + hh - t, x0 + cw - g, y0 + hh),
        "b": (x0 + cw - t, y0 + 0.5 * hh + 0.14 * t, x0 + cw, y0 + hh - g),
        "c": (x0 + cw - t, y0 + g, x0 + cw, y0 + 0.5 * hh - 0.14 * t),
        "d": (x0 + g, y0, x0 + cw - g, y0 + t),
        "e": (x0, y0 + g, x0 + t, y0 + 0.5 * hh - 0.14 * t),
        "f": (x0, y0 + 0.5 * hh + 0.14 * t, x0 + t, y0 + hh - g),
        "g": (x0 + g, y0 + 0.5 * hh - 0.5 * t, x0 + cw - g, y0 + 0.5 * hh + 0.5 * t),
    }
    for k, rect in boxes.items():
        if k in act:
            _fill_rect(img, *rect, col)
        elif dim is not None:
            _fill_rect(img, *rect, dim)


def _make_enamel_atlas(sz: int = 512) -> bpy.types.Material:
    mac, peel = tileable_fbm(sz, sz, 6, 6, 3, 23), tileable_fbm(sz, sz, 28, 28, 2, 79)
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    v, half = yy / float(sz - 1), xx >= (sz * 0.5)
    teal = hex_rgb_srgb("#3d8f8b")[None, None, :] * (0.94 + mac[:, :, None] * 0.14 + peel[:, :, None] * 0.05)
    cream = hex_rgb_srgb("#ddd0ba")[None, None, :] * (0.95 + mac[:, :, None] * 0.09 + peel[:, :, None] * 0.04)
    grime = (np.clip((0.20 - v) / 0.20, 0.0, 1.0)[:, :, None] ** 1.6
             * np.clip(0.55 + mac[:, :, None] * 0.85, 0.15, 0.95) * 0.38)
    diff = np.where(half[:, :, None], cream, teal)
    diff = clamp_dielectric_srgb(diff * (1.0 - grime) + hex_rgb_srgb("#5c564c")[None, None, :] * grime)
    ao = np.clip(0.86 + (mac + 0.5) * 0.14 - grime[:, :, 0] * 0.28, 0.68, 1.0)
    r_teal = np.clip(0.32 + mac * 0.06 + peel * 0.04 + grime[:, :, 0] * 0.42, 0.28, 0.65)
    r_cream = np.clip(0.42 + mac * 0.06 + peel * 0.04 + grime[:, :, 0] * 0.35, 0.36, 0.72)
    arm = np.stack((ao, np.where(half, r_cream, r_teal), np.where(half, 0.05, 0.18).astype(np.float32)), -1)
    nor = clamp_nor_gl(height_to_normal(peel * 0.35 + mac * 0.10, 0.75), min_z=0.78)
    return make_arm_pbr_mat(
        "mat_pump_enamel", pack_jpeg_image("pump_enamel_diff", diff, "sRGB", 88),
        pack_jpeg_image("pump_enamel_arm", arm, "Non-Color", 88),
        pack_jpeg_image("pump_enamel_nor_gl", nor, "Non-Color", 90),
        normal_strength=0.45, ext="CLIP", metallic_guard=1.0, zero_emission=True,
    )


def _make_rubber_mat(sz: int = 256) -> bpy.types.Material:
    mac, fine = tileable_fbm(sz, sz, 6, 6, 3, 53), tileable_fbm(sz, sz, 32, 32, 2, 109)
    ribs = np.sin(np.linspace(0.0, 1.0, sz, dtype=np.float32)[:, None] * math.pi * 32.0) * 0.10
    diff = clamp_dielectric_srgb(hex_rgb_srgb("#33373d")[None, None, :] * (0.94 + mac[:, :, None] * 0.16 + fine[:, :, None] * 0.08))
    rough = np.clip(0.80 + mac * 0.07 + fine * 0.04, 0.72, 0.89)
    arm = np.stack((np.clip(0.80 + (mac + 0.5) * 0.20, 0.74, 1.0), rough, np.full_like(rough, 0.04)), -1)
    nor = clamp_nor_gl(height_to_normal(fine * 0.45 + ribs * 0.25, 1.25), min_z=0.72)
    return make_arm_pbr_mat(
        "mat_pump_rubber", pack_jpeg_image("pump_rubber_diff", diff, "sRGB", 86),
        pack_jpeg_image("pump_rubber_arm", arm, "Non-Color", 86),
        pack_jpeg_image("pump_rubber_nor_gl", nor, "Non-Color", 90),
        normal_strength=0.65, metallic_guard=1.0, zero_emission=True,
    )


def _make_chrome_mat(sz: int = 256) -> bpy.types.Material:
    mac, brush = tileable_fbm(sz, sz, 5, 5, 3, 149), tileable_fbm(sz, sz, 4, 48, 2, 211)
    diff = np.clip(hex_rgb_srgb("#cbd1d9")[None, None, :] * (0.95 + mac[:, :, None] * 0.07 + brush[:, :, None] * 0.05), 0.22, 0.90).astype(np.float32)
    rough = np.clip(0.20 + mac * 0.05 + brush * 0.04, 0.15, 0.29)
    arm = np.stack((np.clip(0.87 + (mac + 0.5) * 0.13, 0.82, 1.0), rough, np.full_like(rough, 0.94)), -1)
    nor = clamp_nor_gl(height_to_normal(brush * 0.50 + mac * 0.10, 0.80), min_z=0.80)
    return make_arm_pbr_mat(
        "mat_pump_chrome", pack_jpeg_image("pump_chrome_diff", diff, "sRGB", 88),
        pack_jpeg_image("pump_chrome_arm", arm, "Non-Color", 88),
        pack_jpeg_image("pump_chrome_nor_gl", nor, "Non-Color", 90),
        normal_strength=0.35, metallic_guard=1.0, zero_emission=True,
    )


def _make_display_mat(sz: int = 512) -> bpy.types.Material:
    grain = tileable_fbm(sz, sz, 8, 8, 2, 67)
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    u, v = (xx + 0.5) / sz, (yy + 0.5) / sz
    vign = 1.0 - 0.30 * np.clip(((u - 0.5) * 2.0) ** 2 + ((v - 0.5) * 2.0) ** 2, 0.0, 1.0)
    diff = hex_rgb_srgb("#d2c4ac")[None, None, :] * (0.94 + grain[:, :, None] * 0.07) * vign[:, :, None]
    emis = hex_rgb_srgb("#ffca88")[None, None, :] * (0.14 * vign[:, :, None])
    border = (u < 0.035) | (u > 0.965) | (v < 0.035) | (v > 0.965)
    diff[border], emis[border] = hex_rgb_srgb("#46423d"), 0.0
    _fill_rect(diff, 0.14, 0.535, 0.86, 0.550, hex_rgb_srgb("#6d6255"))

    w_out, w_in = _rrect_mask(sz, sz, 0.15, 0.60, 0.85, 0.87, 0.032), _rrect_mask(sz, sz, 0.175, 0.625, 0.825, 0.845, 0.022)
    diff[w_out], emis[w_out] = hex_rgb_srgb("#4d433b"), 0.0
    wg = np.exp(-((v - 0.735) / 0.14) ** 2 - ((u - 0.5) / 0.40) ** 2)
    diff[w_in] = hex_rgb_srgb("#4c3322") * 0.72 + hex_rgb_srgb("#a8652c") * (0.35 * wg[w_in, None])
    emis[w_in] = hex_rgb_srgb("#ff9a38") * (0.34 * wg[w_in, None])
    a_hi, a_dim, a_em = hex_rgb_srgb("#ffd984"), hex_rgb_srgb("#6e4726"), hex_rgb_srgb("#ffae44")
    for ch, dx in (("0", 0.235), ("0", 0.360), ("0", 0.525), ("0", 0.650)):
        _draw_7seg(diff, ch, dx, 0.665, 0.095, 0.145, 0.023, a_hi, a_dim)
        _draw_7seg(emis, ch, dx, 0.665, 0.095, 0.145, 0.023, a_em)
    _fill_rect(diff, 0.478, 0.668, 0.504, 0.694, a_hi)
    _fill_rect(emis, 0.478, 0.668, 0.504, 0.694, a_em)
    for r in ((0.30, 0.895, 0.70, 0.916), (0.28, 0.562, 0.52, 0.580), (0.61, 0.468, 0.81, 0.486)):
        _fill_rect(diff, *r, hex_rgb_srgb("#5e5245"))
    for bx, by, bw, bh in ((0.18, 0.33, 0.28, 0.13), (0.18, 0.18, 0.12, 0.10), (0.34, 0.18, 0.12, 0.10)):
        rm = _rrect_mask(sz, sz, bx, by, bx + bw, by + bh, 0.015)
        diff[rm], emis[rm] = hex_rgb_srgb("#3b3733"), 0.0
        _fill_rect(diff, bx + 0.018, by + 0.032, bx + bw - 0.018, by + bh - 0.032, hex_rgb_srgb("#554f48"))

    b_out, b_in = _rrect_mask(sz, sz, 0.57, 0.14, 0.85, 0.44, 0.028), _rrect_mask(sz, sz, 0.59, 0.16, 0.83, 0.42, 0.020)
    diff[b_out], emis[b_out] = hex_rgb_srgb("#332f2b"), 0.0
    diff[b_in], emis[b_in] = hex_rgb_srgb("#e6b33c"), hex_rgb_srgb("#f2a82e") * 0.46
    ink, zero = hex_rgb_srgb("#2d2925"), np.zeros(3, np.float32)
    for ch, dx in (("8", 0.620), ("7", 0.720)):
        _draw_7seg(diff, ch, dx, 0.195, 0.082, 0.190, 0.021, ink)
        _draw_7seg(emis, ch, dx, 0.195, 0.082, 0.190, 0.021, zero)

    arm = np.stack((np.full((sz, sz), 0.96, np.float32), np.full((sz, sz), 0.14, np.float32), np.zeros((sz, sz), np.float32)), -1)
    nor = np.dstack((np.full((sz, sz), 0.5, np.float32), np.full((sz, sz), 0.5, np.float32), np.ones((sz, sz), np.float32)))
    mat = make_arm_pbr_mat(
        "mat_pump_display", pack_jpeg_image("pump_disp_diff", clamp_dielectric_srgb(diff), "sRGB", 92),
        pack_jpeg_image("pump_disp_arm", arm, "Non-Color", 88), pack_jpeg_image("pump_disp_nor_gl", nor, "Non-Color", 92),
        normal_strength=0.15, ext="CLIP", metallic_guard=0.0,
    )
    nt = mat.node_tree
    bsdf, tc = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), next(n for n in nt.nodes if n.type == "TEX_COORD")
    e_n = nt.nodes.new("ShaderNodeTexImage")
    e_n.image, e_n.extension = pack_jpeg_image("pump_disp_emis", np.clip(emis, 0.0, 1.0), "sRGB", 90), "CLIP"
    nt.links.new(tc.outputs["UV"], e_n.inputs["Vector"])
    nt.links.new(e_n.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.65
    return mat


def _assign_atlas_uv(faces: list[bmesh.types.BMFace], uv_layer, half: str) -> None:
    u0, u1 = (0.04, 0.46) if half == "teal" else (0.54, 0.96)
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for loop in f.loops:
            co = loop.vert.co
            ur = co.y if nx >= ny and nx >= nz else co.x
            vr = co.z / TARGET_H if max(nx, ny) >= nz else (co.y + 0.31) / 0.62
            loop[uv_layer].uv = (float(u0 + (u1 - u0) * (0.5 + np.clip(ur / 0.62, -0.5, 0.5))), float(np.clip(vr, 0.03, 0.97)))


def _loft_rrect(bm, tiers, mat_idx: int, *, segs: int = 3, cap_bot=False, cap_top=False, smooth=True):
    rings = [[bm.verts.new((x, y, z)) for x, y in rounded_rect_pts(hx, hy, r, segs)] for z, hx, hy, r in tiers]
    n, out = len(rings[0]), []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(n):
            f = bm.faces.new((r0[s], r0[(s + 1) % n], r1[(s + 1) % n], r1[s]))
            f.material_index, f.smooth = mat_idx, smooth
            out.append(f)
    for do, verts in ((cap_bot, list(reversed(rings[0]))), (cap_top, rings[-1])):
        if do:
            f = bm.faces.new(verts)
            f.material_index, f.smooth = mat_idx, False
            out.append(f)
    return out


def _add_box(bm, center, size, mat_idx: int, rot=None):
    xf = mathutils.Matrix.Translation(center) @ (rot if rot else mathutils.Matrix.Identity(4))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((*size, 1.0)))
    vs = set(res["verts"])
    faces = [f for f in {f for v in vs for f in v.link_faces} if all(v in vs for v in f.verts)]
    for f in faces:
        f.material_index, f.smooth = mat_idx, False
    return faces


def _sweep_tube(bm, pts, segs: int, mat_idx: int, cap_ends=False):
    rings, prev_n = [], mathutils.Vector((1.0, 0.0, 0.0))
    for i, (p, rad) in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)][0] - pts[max(i - 1, 0)][0]).normalized()
        if abs(t.dot(prev_n)) > 0.92:
            prev_n = mathutils.Vector((0.0, 1.0, 0.0)) if abs(t.y) < 0.8 else mathutils.Vector((1.0, 0.0, 0.0))
        b = t.cross(prev_n).normalized()
        n = b.cross(t).normalized()
        prev_n = n
        rings.append([bm.verts.new(p + (n * math.cos(2 * math.pi * s / segs) + b * math.sin(2 * math.pi * s / segs)) * rad) for s in range(segs)])
    out = []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            f = bm.faces.new((r0[s], r0[(s + 1) % segs], r1[(s + 1) % segs], r1[s]))
            f.material_index, f.smooth = mat_idx, True
            out.append(f)
    if cap_ends and rings:
        for rev, ring in ((True, rings[0]), (False, rings[-1])):
            f = bm.faces.new(list(reversed(ring)) if rev else ring)
            f.material_index, f.smooth = mat_idx, False
            out.append(f)
    return out


def _add_frame(bm, coord: float, axis: str, sign: float, hw: float, z0: float, z1: float, b: float, d: float, mat_idx: int, off: float = 0.0):
    zc, hh, mid = 0.5 * (z0 + z1), z1 - z0, coord + sign * 0.5 * d
    for lat, zp, wl, hz in ((off, z1 - 0.5 * b, 2 * hw, b), (off, z0 + 0.5 * b, 2 * hw, b),
                            (off - hw + 0.5 * b, zc, b, hh - 2 * b), (off + hw - 0.5 * b, zc, b, hh - 2 * b)):
        _add_box(bm, (mid, lat, zp) if axis == "X" else (lat, mid, zp), (d, wl, hz) if axis == "X" else (wl, d, hz), mat_idx)


def _bezier(p0, p1, p2, p3, steps: int):
    return [p0 * (1 - t) ** 3 + p1 * 3 * (1 - t) ** 2 * t + p2 * 3 * (1 - t) * t ** 2 + p3 * t ** 3
            for t in (i / float(steps) for i in range(steps + 1))]


def _finalize(name: str, bm: bmesh.types.BMesh, mats, bake_vcol=True) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=100)
    if bake_vcol:
        bake_ao_cavity_height_vcol(obj, samples=12, attr_name="Col", distance=0.45)
        soften_vcol(obj, ao_floor=0.76, ao_blend=0.38, curv_blend=0.28, height_floor=0.46)
    return obj


def _build_body(mat_enamel, mat_rubber) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    teal_f, cream_f = [], []
    # Stepped dark cast-metal plinth base (0.00..0.095 m)
    _loft_rrect(bm, [(0.000, 0.310, 0.280, 0.075), (0.045, 0.308, 0.278, 0.074),
                     (0.075, 0.288, 0.258, 0.068), (0.095, 0.282, 0.252, 0.066)], MAT_RUBBER, cap_bot=True)
    # Main turquoise enamel cabinet w/ crisp upper shoulder ring (0.095..1.56 m)
    teal_f += _loft_rrect(bm, [(0.095, 0.280, 0.250, 0.066), (0.940, 0.280, 0.250, 0.066),
                               (1.070, 0.274, 0.244, 0.064), (1.535, 0.268, 0.238, 0.062),
                               (1.560, 0.268, 0.238, 0.062)], MAT_ENAMEL, cap_top=True)
    # Front/rear cream panels + lower Art Deco center turquoise divider
    for sx in (1.0, -1.0):
        cream_f += _add_box(bm, (sx * 0.279, 0.0, 0.515), (0.012, 0.355, 0.815), MAT_ENAMEL)
        teal_f += _add_box(bm, (sx * 0.285, 0.0, 0.510), (0.010, 0.145, 0.775), MAT_ENAMEL)
        cream_f += _add_box(bm, (sx * 0.271, 0.0, 1.318), (0.012, 0.382, 0.448), MAT_ENAMEL)
    # Domed brushed-cream top crown cap (1.565..1.78 m)
    cream_f += _loft_rrect(bm, [(1.565, 0.266, 0.236, 0.064), (1.635, 0.260, 0.230, 0.072),
                                (1.705, 0.236, 0.205, 0.082), (1.756, 0.185, 0.155, 0.074),
                                (1.780, 0.115, 0.095, 0.052)], MAT_ENAMEL, cap_top=True)
    # Lower vented louver grilles (+/-Y)
    for sy in (1.0, -1.0):
        _add_box(bm, (0.0, sy * 0.250, 0.300), (0.200, 0.012, 0.265), MAT_RUBBER)
        for i in range(5):
            teal_f += _add_box(bm, (0.0, sy * 0.258, 0.205 + i * 0.048), (0.182, 0.016, 0.014),
                               MAT_ENAMEL, mathutils.Matrix.Rotation(math.radians(sy * 28.0), 4, "X"))
    # Recessed holster alcove, rubberized nozzle grip & trigger (+Y side, slightly +X)
    _add_box(bm, (0.055, 0.242, 1.255), (0.125, 0.022, 0.340), MAT_RUBBER)
    _sweep_tube(bm, [(mathutils.Vector((0.055, 0.312, 1.265)), 0.021),
                     (mathutils.Vector((0.055, 0.326, 1.195)), 0.019),
                     (mathutils.Vector((0.055, 0.330, 1.115)), 0.018)], 8, MAT_RUBBER, True)
    _add_box(bm, (0.055, 0.294, 1.190), (0.014, 0.044, 0.095), MAT_RUBBER)
    # Wide sweeping gravity U-loop rubber hose (elbow -X -> wide open bottom arch -> nozzle +X)
    hose_pts = _bezier(mathutils.Vector((-0.075, 0.335, 0.742)),
                       mathutils.Vector((-0.185, 0.360, 0.085)),
                       mathutils.Vector((0.180, 0.364, 0.095)),
                       mathutils.Vector((0.055, 0.330, 1.118)), 18)
    _sweep_tube(bm, [(p, 0.0175) for p in hose_pts], 8, MAT_RUBBER)
    apply_box_uv(bm, scale=2.2, layer_name="UVMap")
    _assign_atlas_uv(teal_f, uv, "teal")
    _assign_atlas_uv(cream_f, uv, "cream")
    return _finalize("fuel_pump_body", bm, [mat_enamel, mat_rubber])


def _build_trim(mat_chrome) -> bpy.types.Object:
    bm = bmesh.new()
    # Lower plinth scuff ring & upper crown collar
    _loft_rrect(bm, [(0.042, 0.312, 0.282, 0.075), (0.060, 0.308, 0.278, 0.074), (0.098, 0.286, 0.256, 0.068)], 0)
    _loft_rrect(bm, [(1.548, 0.273, 0.243, 0.064), (1.564, 0.278, 0.248, 0.065), (1.580, 0.270, 0.240, 0.064)], 0)
    # Sleek twin-rib mid-height chrome horizontal wrap band (0.94..1.06 m)
    _loft_rrect(bm, [(0.938, 0.282, 0.252, 0.066), (0.954, 0.296, 0.266, 0.068), (0.992, 0.289, 0.259, 0.067),
                     (1.012, 0.289, 0.259, 0.067), (1.048, 0.295, 0.265, 0.068), (1.066, 0.276, 0.246, 0.065)], 0)
    # Front/rear display chrome bezels + holster bezel/cradle
    for sx in (1.0, -1.0):
        _add_frame(bm, sx * 0.272, "X", sx, 0.180, 1.118, 1.508, 0.022, 0.026, 0)
    _add_frame(bm, 0.246, "Y", 1.0, 0.072, 1.078, 1.432, 0.016, 0.022, 0, off=0.055)
    _add_box(bm, (0.055, 0.268, 1.090), (0.092, 0.042, 0.014), 0)
    # Chrome flange + 90-deg elbow fitting offset at x=-0.075 to frame open U-loop
    _sweep_tube(bm, [(mathutils.Vector((-0.075, 0.244, 0.795)), 0.044),
                     (mathutils.Vector((-0.075, 0.264, 0.795)), 0.036)], 10, 0, True)
    elbow = _bezier(mathutils.Vector((-0.075, 0.258, 0.795)), mathutils.Vector((-0.075, 0.322, 0.795)),
                    mathutils.Vector((-0.075, 0.335, 0.785)), mathutils.Vector((-0.075, 0.335, 0.740)), 5)
    _sweep_tube(bm, [(p, 0.022) for p in elbow], 8, 0, True)
    # Sculpted chrome nozzle barrel, collar & curved spout tucked into holster (+X)
    _sweep_tube(bm, [(mathutils.Vector((0.055, 0.318, 1.280)), 0.028), (mathutils.Vector((0.055, 0.295, 1.325)), 0.025),
                     (mathutils.Vector((0.055, 0.265, 1.365)), 0.016), (mathutils.Vector((0.055, 0.246, 1.385)), 0.012)], 8, 0, True)
    _add_box(bm, (0.055, 0.330, 1.120), (0.032, 0.032, 0.022), 0)
    apply_box_uv(bm, scale=2.4, layer_name="UVMap")
    return _finalize("fuel_pump_trim", bm, [mat_chrome])


def _build_display(mat_display) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    hw, z0, z1 = 0.158, 1.140, 1.486
    f_pos = bm.faces.new([bm.verts.new((0.281, -hw, z0)), bm.verts.new((0.281, hw, z0)),
                          bm.verts.new((0.281, hw, z1)), bm.verts.new((0.281, -hw, z1))])
    f_neg = bm.faces.new([bm.verts.new((-0.281, hw, z0)), bm.verts.new((-0.281, -hw, z0)),
                          bm.verts.new((-0.281, -hw, z1)), bm.verts.new((-0.281, hw, z1))])
    for f in (f_pos, f_neg):
        f.material_index, f.smooth = 0, False
        for loop, c in zip(f.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
            loop[uv].uv = c
    return _finalize("fuel_pump_display", bm, [mat_display], bake_vcol=False)


def build_fuel_pump(out_dir: str) -> None:
    """Build and export ``fuel_pump.glb`` into ``out_dir``."""
    clear_scene()
    objs = [_build_body(_make_enamel_atlas(512), _make_rubber_mat(256)),
            _build_trim(_make_chrome_mat(256)), _build_display(_make_display_mat(512))]
    reground_z0(objs)
    bmin, bmax = world_bounds(objs)
    cur_h = bmax[2] - bmin[2]
    if abs(cur_h - TARGET_H) > 0.005 and cur_h > 1e-4:
        xf = mathutils.Matrix.Scale(TARGET_H / cur_h, 4)
        for o in objs:
            o.data.transform(xf)
            o.data.update()
        reground_z0(objs)
        bmin, bmax = world_bounds(objs)
    total_tris = sum(tri_count(o) for o in objs)
    assert total_tris <= MAX_TRIS, f"fuel_pump tris={total_tris} > {MAX_TRIS}"
    drop_unused_images()
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "fuel_pump.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    size = os.path.getsize(out_path)
    assert size <= MAX_BYTES, f"fuel_pump size={size} > {MAX_BYTES}"
    print(f"FUEL_PUMP | {size:,} bytes | {total_tris} tris | mats={len(bpy.data.materials)} | "
          f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | minZ={bmin[2]:.4f}")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build fuel_pump.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_fuel_pump(os.path.abspath(_parse_args().out_dir))
