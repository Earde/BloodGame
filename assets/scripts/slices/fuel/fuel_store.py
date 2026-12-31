"""Blender 5.3 builder for the Vice Coast 24/7 Art Deco convenience store (fuel_store.glb).

Footprint (Blender Z-up -> glTF Y-up): front facade faces Blender +X (glTF +X / East) with a wide
open doorway (1.80 m x 2.30 m) and enterable interior. Exports 6 meshes & 6 ARM-occluded materials.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import struct
import sys
import bmesh
import bpy
from mathutils import Matrix, Vector

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import soften_vcol
from lib.blender_utils import REPO_ROOT, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol, clear_scene, drop_unused_images, export_glb, export_lod1_glb, reground_z0, rounded_rect_pts, tri_count, world_bounds
from lib.pbr_materials import apply_edge_split
from slices.fuel.fuel_store_materials import _build_glass_mat, _build_interior_mat, _build_lights_mat, _build_sign_mat, _build_trim_mat, _build_walls_mat

WX0, WX1, WY0, WY1 = -2.58, 2.38, -3.66, 3.66
IX0, IX1, IY0, IY1 = -2.42, 2.22, -3.50, 3.50
FLOOR_Z, PLINTH_Z, CEIL_Z, ROOF_Z = 0.020, 0.680, 3.000, 3.180
PARA_Z0, PARA_Z1, DOOR_Y, DOOR_H, WIN_Z1 = 3.120, 3.860, 0.900, 2.300, 2.520
SIGN_X, SIGN_CZ, SIGN_HY, SIGN_HZ, SIGN_R = 1.550, 4.840, 1.980, 0.560, 0.440
SIGN_FACE_HY, SIGN_FACE_HZ, SIGN_DIV_U = SIGN_HY - 0.12, SIGN_HZ - 0.12, 688.0 / 1023.0
TV_TEAL, TV_CORAL, TV_AWN, TV_CHR, TV_SLT = (0.03, 0.17), (0.23, 0.37), (0.43, 0.57), (0.63, 0.77), (0.83, 0.97)


def _uv_band(bm: bmesh.types.BMesh, faces, v0: float, v1: float, u0: float = 0.0, u1: float = 1.0, scale: float = 0.42) -> None:
    uv = bm.loops.layers.uv.verify()
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for lp in f.loops:
            co = lp.vert.co
            u, v = (co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y))
            lp[uv].uv = (u0 + ((u * scale) % 1.0) * (u1 - u0), v0 + ((v * scale) % 1.0) * (v1 - v0))


def _box_uv(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float, sx: float, sy: float, vr: tuple[float, float], u0: float = 0.0, u1: float = 1.0, scale: float = 0.42) -> list[bmesh.types.BMFace]:
    xf = Matrix.Translation((cx, cy, (z0 + z1) * 0.5)) @ Matrix.Diagonal((sx, sy, z1 - z0, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    faces = [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)]
    _uv_band(bm, faces, vr[0], vr[1], u0, u1, scale)
    return faces


def _strut_uv(bm: bmesh.types.BMesh, p0: tuple[float, float, float], p1: tuple[float, float, float], thickness: float, vr: tuple[float, float]) -> None:
    a, b = Vector(p0), Vector(p1)
    delta = b - a
    if delta.length < 1e-4:
        return
    rot = Vector((0.0, 0.0, 1.0)).rotation_difference(delta.normalized()).to_matrix().to_4x4()
    xf = Matrix.Translation((a + b) * 0.5) @ rot @ Matrix.Diagonal((thickness, thickness, delta.length, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    _uv_band(bm, [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)], vr[0], vr[1])


def _ring_extrude(bm: bmesh.types.BMesh, outer_pts, inner_pts, z0: float, z1: float, vr: tuple[float, float]) -> None:
    ob, ot = [bm.verts.new((x, y, z0)) for x, y in outer_pts], [bm.verts.new((x, y, z1)) for x, y in outer_pts]
    ib, it = [bm.verts.new((x, y, z0)) for x, y in inner_pts], [bm.verts.new((x, y, z1)) for x, y in inner_pts]
    faces = [
        bm.faces.new(q) for i in range(len(outer_pts)) for j in ((i + 1) % len(outer_pts),)
        for q in ((ob[i], ob[j], ot[j], ot[i]), (ib[j], ib[i], it[i], it[j]), (ot[i], ot[j], it[j], it[i]), (ib[i], ib[j], ob[j], ob[i]))
    ]
    _uv_band(bm, faces, vr[0], vr[1], 0.0, 1.0, 0.38)
    for f in faces:
        f.smooth = abs(f.normal.z) < 0.5


def _rounded_slab(bm: bmesh.types.BMesh, cx: float, cy: float, hx: float, hy: float, r: float, z0: float, z1: float, vr: tuple[float, float], segs: int = 5) -> None:
    pts = [(cx + x, cy + y) for x, y in rounded_rect_pts(hx, hy, r, segs)]
    rb, rt = [bm.verts.new((x, y, z0)) for x, y in pts], [bm.verts.new((x, y, z1)) for x, y in pts]
    sides = [bm.faces.new((rb[i], rb[(i + 1) % len(pts)], rt[(i + 1) % len(pts)], rt[i])) for i in range(len(pts))]
    _uv_band(bm, sides + [bm.faces.new(list(reversed(rb))), bm.faces.new(rt)], vr[0], vr[1], 0.0, 1.0, 0.38)
    for f in sides:
        f.smooth = True


def _pill_slab_x(bm: bmesh.types.BMesh, x0: float, x1: float, hy: float, hz: float, r: float, vr: tuple[float, float], segs: int = 8) -> None:
    pts = rounded_rect_pts(hy, hz, r, segs)
    vb, vt = [bm.verts.new((x0, y, SIGN_CZ + z)) for y, z in pts], [bm.verts.new((x1, y, SIGN_CZ + z)) for y, z in pts]
    sides = [bm.faces.new((vb[i], vt[i], vt[(i + 1) % len(pts)], vb[(i + 1) % len(pts)])) for i in range(len(pts))]
    _uv_band(bm, sides + [bm.faces.new(list(reversed(vb))), bm.faces.new(vt)], vr[0], vr[1], 0.0, 1.0, 0.38)
    for f in sides:
        f.smooth = True


def _pill_ring_x(
    bm: bmesh.types.BMesh, x0: float, x1: float, hy0: float, hz0: float, r0: float,
    hy1: float, hz1: float, r1: float, vr: tuple[float, float], segs: int = 8,
) -> None:
    op, ip = rounded_rect_pts(hy0, hz0, r0, segs), rounded_rect_pts(hy1, hz1, r1, segs)
    ob, ot = [bm.verts.new((x0, y, SIGN_CZ + z)) for y, z in op], [bm.verts.new((x1, y, SIGN_CZ + z)) for y, z in op]
    ib, it = [bm.verts.new((x0, y, SIGN_CZ + z)) for y, z in ip], [bm.verts.new((x1, y, SIGN_CZ + z)) for y, z in ip]
    faces = [
        bm.faces.new(q) for i in range(len(op)) for j in ((i + 1) % len(op),)
        for q in ((ob[i], ot[i], ot[j], ob[j]), (ib[j], it[j], it[i], ib[i]), (ot[i], it[i], it[j], ot[j]), (ib[i], ob[i], ob[j], ib[j]))
    ]
    _uv_band(bm, faces, vr[0], vr[1], 0.0, 1.0, 0.38)
    for f in faces:
        f.smooth = abs(f.normal.x) < 0.5


def _arch_pier_x(bm: bmesh.types.BMesh, x0: float, x1: float, hy: float, z0: float, z1: float, r: float, vr: tuple[float, float], segs: int = 6) -> None:
    rr = min(r, hy * 0.9, (z1 - z0) * 0.45)
    pts = [(-hy, z0), (hy, z0)]
    pts += [(hy - rr + math.cos(math.pi * 0.5 * i / segs) * rr, z1 - rr + math.sin(math.pi * 0.5 * i / segs) * rr) for i in range(segs + 1)]
    pts += [(-hy + rr + math.cos(math.pi * 0.5 + math.pi * 0.5 * i / segs) * rr, z1 - rr + math.sin(math.pi * 0.5 + math.pi * 0.5 * i / segs) * rr) for i in range(segs + 1)]
    vb, vt = [bm.verts.new((x0, y, z)) for y, z in pts], [bm.verts.new((x1, y, z)) for y, z in pts]
    sides = [bm.faces.new((vb[i], vb[(i + 1) % len(pts)], vt[(i + 1) % len(pts)], vt[i])) for i in range(len(pts))]
    _uv_band(bm, sides + [bm.faces.new(list(reversed(vb))), bm.faces.new(vt)], vr[0], vr[1], 0.0, 1.0, 0.38)
    for f in sides:
        f.smooth = abs(f.normal.z) < 0.8


def _finalize(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, do_vcol: bool = True, recalc: bool = True) -> bpy.types.Object:
    if recalc:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if do_vcol:
        apply_edge_split(obj, angle_deg=42.0)
        apply_bevel_and_weighted_normals(obj, width=0.0, weight=60)
        bake_ao_cavity_height_vcol(obj, samples=12, attr_name="Col", distance=0.80)
        soften_vcol(obj, ao_floor=0.86, ao_blend=0.28, curv_blend=0.22, height_floor=0.58)
    return obj


def _build_walls(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    tx, ty, xc, stucco, coral, roof = WX1 - IX1, WY1 - IY1, (WX1 + IX1) * 0.5, (0.02, 0.48), (0.52, 0.78), (0.82, 0.98)
    for args in (((WX0 + IX0) * 0.5, 0.0, 0.0, PLINTH_Z, tx, WY1 - WY0, coral), ((WX0 + IX0) * 0.5, 0.0, PLINTH_Z, ROOF_Z, tx, WY1 - WY0, stucco),
                 (xc, 0.0, WIN_Z1, ROOF_Z, tx, WY1 - WY0, stucco), (-1.05, 1.65, ROOF_Z + 0.03, ROOF_Z + 0.72, 1.10, 0.88, roof)):
        _box_uv(bm, *args)
    for sy in (-1.0, 1.0):
        yc = sy * (WY1 + IY1) * 0.5
        for args in (((WX0 + WX1) * 0.5, yc, 0.0, PLINTH_Z, WX1 - WX0, ty, coral), ((WX0 + 0.75) * 0.5, yc, PLINTH_Z, WIN_Z1, 0.75 - WX0, ty, stucco),
                     ((1.95 + WX1) * 0.5, yc, PLINTH_Z, WIN_Z1, WX1 - 1.95, ty, stucco), ((WX0 + WX1) * 0.5, yc, WIN_Z1, ROOF_Z, WX1 - WX0, ty, stucco),
                     (xc, sy * 2.28, 0.0, PLINTH_Z, tx, 2.76, coral), (xc, sy * 1.06, PLINTH_Z, WIN_Z1, tx, 0.32, stucco), (xc, sy * 3.42, PLINTH_Z, WIN_Z1, tx, 0.48, stucco)):
            _box_uv(bm, *args)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            cx, cy = (WX0 + 0.14 if sx < 0 else WX1 - 0.14), sy * (WY1 - 0.14)
            _rounded_slab(bm, cx, cy, 0.25, 0.25, 0.14, 0.0, PLINTH_Z, coral, 4)
            _rounded_slab(bm, cx, cy, 0.22, 0.22, 0.13, PLINTH_Z, PARA_Z0, stucco, 4)
            _rounded_slab(bm, cx, cy, 0.16, 0.16, 0.09, PARA_Z0 - 0.04, PARA_Z1 - 0.08, coral, 4)
    _rounded_slab(bm, -0.10, 0.0, 2.48, 3.66, 0.30, CEIL_Z, ROOF_Z, stucco)
    _ring_extrude(bm, rounded_rect_pts(2.675, 3.775, 0.42, 6), rounded_rect_pts(2.38, 3.48, 0.26, 6), PARA_Z0, PARA_Z1, stucco)
    _rounded_slab(bm, 0.0, 0.0, 2.40, 3.50, 0.24, ROOF_Z - 0.02, ROOF_Z + 0.03, roof)
    _arch_pier_x(bm, 2.34, 2.66, 1.18, PARA_Z0 - 0.06, 4.02, 0.16, coral, 5)
    _arch_pier_x(bm, 2.36, 2.74, 0.80, 2.56, 4.26, 0.18, stucco, 5)
    _arch_pier_x(bm, 2.38, 2.80, 0.52, 2.60, 4.46, 0.22, coral, 6)
    for ky in (-1.45, 0.05):
        _box_uv(bm, -0.75, ky, ROOF_Z + 0.03, ROOF_Z + 0.28, 1.24, 0.86, roof)
    return _finalize("fuel_store_walls", bm, mat)


def _add_storefront_awning(bm: bmesh.types.BMesh, uv, sy: float) -> None:
    """Deepened striped Art Deco awning with 0.16 m valance drop and chrome brackets."""
    yc, awn_x = sy * 2.20, 2.88
    span = awn_x - WX1
    pts = (
        (WX1, yc - 1.02, 2.82), (WX1, yc + 1.02, 2.82), (awn_x, yc + 1.02, 2.50), (awn_x, yc - 1.02, 2.50),
        (WX1, yc - 1.02, 2.75), (WX1, yc + 1.02, 2.75), (awn_x, yc + 1.02, 2.43), (awn_x, yc - 1.02, 2.43),
    )
    vs = [bm.verts.new(p) for p in pts]
    for q in ((0, 1, 2, 3), (7, 6, 5, 4), (3, 2, 6, 7), (0, 3, 7, 4), (2, 1, 5, 6)):
        f = bm.faces.new([vs[i] for i in q])
        for lp in f.loops:
            lp[uv].uv = ((lp.vert.co.y - (yc - 1.02)) * 0.65, TV_AWN[0] + max(0.0, min(1.0, (lp.vert.co.x - WX1) / span)) * (TV_AWN[1] - TV_AWN[0]))
    for f in _box_uv(bm, awn_x - 0.015, yc, 2.34, 2.50, 0.03, 2.06, TV_AWN):
        for lp in f.loops:
            lp[uv].uv = ((lp.vert.co.y - (yc - 1.02)) * 0.65, TV_AWN[0] + max(0.0, min(1.0, (lp.vert.co.z - 2.34) / 0.16)) * (TV_AWN[1] - TV_AWN[0]))
    _box_uv(bm, awn_x - 0.015, yc, 2.315, 2.345, 0.042, 2.09, TV_CHR)
    for dy in (-0.98, 0.98):
        py = yc + dy
        _box_uv(bm, (WX1 + awn_x - 0.02) * 0.5, py, 2.385, 2.42, span - 0.02, 0.034, TV_CHR)
        _box_uv(bm, WX1 + 0.015, py, 2.34, 2.45, 0.03, 0.07, TV_CHR)
        _box_uv(bm, WX1 + 0.015, py, 2.05, 2.15, 0.03, 0.07, TV_CHR)
        _strut_uv(bm, (WX1 + 0.02, py, 2.10), (awn_x - 0.06, py, 2.395), 0.028, TV_CHR)


def _add_sign_frame(bm: bmesh.types.BMesh) -> None:
    """Pill fascia bezels, flanking speed-fins, crest crown, proud divider bars, and pylons."""
    _pill_ring_x(bm, SIGN_X - 0.20, SIGN_X + 0.20, SIGN_HY, SIGN_HZ, SIGN_R, SIGN_HY - 0.09, SIGN_HZ - 0.09, SIGN_R - 0.08, TV_TEAL)
    _pill_ring_x(bm, SIGN_X - 0.245, SIGN_X + 0.245, SIGN_HY - 0.05, SIGN_HZ - 0.05, SIGN_R - 0.04, SIGN_HY - 0.12, SIGN_HZ - 0.12, SIGN_R - 0.10, TV_CHR)
    _pill_ring_x(bm, SIGN_X - 0.222, SIGN_X + 0.222, SIGN_HY - 0.08, SIGN_HZ - 0.08, SIGN_R - 0.06, SIGN_HY - 0.13, SIGN_HZ - 0.13, SIGN_R - 0.11, TV_CORAL)
    _pill_slab_x(bm, SIGN_X - 0.208, SIGN_X + 0.208, SIGN_HY - 0.11, SIGN_HZ - 0.11, SIGN_R - 0.09, TV_SLT)
    fins = ((0.0, 0.036, 2.28, 0.258, TV_CHR), (0.13, 0.028, 2.18, 0.238, TV_CORAL), (-0.13, 0.028, 2.18, 0.238, TV_CORAL), (0.25, 0.022, 2.08, 0.218, TV_CHR), (-0.25, 0.022, 2.08, 0.218, TV_CHR))
    for sy in (-1.0, 1.0):
        for dz, half_h, y_end, hx, vr in fins:
            y0 = SIGN_HY - 0.22
            _box_uv(bm, SIGN_X, sy * (y0 + y_end) * 0.5, SIGN_CZ + dz - half_h, SIGN_CZ + dz + half_h, hx * 2.0, y_end - y0, vr)
        for ry in (1.02, 1.36):
            _box_uv(bm, SIGN_X, sy * ry, SIGN_CZ + SIGN_HZ - 0.05, SIGN_CZ + SIGN_HZ + 0.032, 0.515, 0.055, TV_CHR)
            _box_uv(bm, SIGN_X, sy * ry, SIGN_CZ - SIGN_HZ - 0.032, SIGN_CZ - SIGN_HZ + 0.05, 0.515, 0.055, TV_CHR)
    for z0, z1, width, hx, vr in ((SIGN_CZ + SIGN_HZ - 0.04, SIGN_CZ + SIGN_HZ + 0.05, 1.04, 0.242, TV_CORAL), (SIGN_CZ + SIGN_HZ + 0.04, SIGN_CZ + SIGN_HZ + 0.12, 0.68, 0.258, TV_CHR), (SIGN_CZ + SIGN_HZ + 0.11, SIGN_CZ + SIGN_HZ + 0.18, 0.34, 0.228, TV_TEAL)):
        _box_uv(bm, SIGN_X, 0.0, z0, z1, hx * 2.0, width, vr)
    y_div = -SIGN_FACE_HY + (2.0 * SIGN_FACE_HY) * SIGN_DIV_U
    _box_uv(bm, SIGN_X + 0.223, y_div, SIGN_CZ - 0.30, SIGN_CZ + 0.30, 0.026, 0.032, TV_CHR)
    for cz in (SIGN_CZ - 0.31, SIGN_CZ + 0.31):
        _box_uv(bm, SIGN_X + 0.226, y_div, cz - 0.018, cz + 0.018, 0.032, 0.058, TV_CORAL)
    for py in (-1.12, 1.12):
        _box_uv(bm, SIGN_X, py, ROOF_Z + 0.02, SIGN_CZ - SIGN_HZ + 0.05, 0.18, 0.18, TV_TEAL)
        _box_uv(bm, SIGN_X, py, ROOF_Z + 0.02, SIGN_CZ - SIGN_HZ + 0.05, 0.22, 0.06, TV_CHR)
        _box_uv(bm, SIGN_X, py, ROOF_Z + 0.02, ROOF_Z + 0.14, 0.24, 0.24, TV_CORAL)
        for cz in (ROOF_Z + 0.42, ROOF_Z + 0.78):
            _box_uv(bm, SIGN_X, py, cz - 0.025, cz + 0.025, 0.23, 0.23, TV_CHR)


def _build_trim(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    for z0, z1, vr in ((3.20, 3.29, TV_TEAL), (3.40, 3.50, TV_CORAL), (3.57, 3.66, TV_TEAL), (3.76, 3.84, TV_CHR)):
        _ring_extrude(bm, rounded_rect_pts(2.705, 3.805, 0.44, 6), rounded_rect_pts(2.64, 3.74, 0.39, 6), z0, z1, vr)
    for z0, z1, vr in ((2.52, 2.59, TV_CORAL), (2.63, 2.69, TV_TEAL)):
        _ring_extrude(bm, rounded_rect_pts(2.64, 3.73, 0.36, 5), rounded_rect_pts(2.58, 3.67, 0.32, 5), z0, z1, vr)
    pz0, pz1 = PLINTH_Z - 0.04, PLINTH_Z + 0.02
    _box_uv(bm, WX0 - 0.03, 0.0, pz0, pz1, 0.06, (WY1 - 0.14) * 2.0, TV_TEAL)
    for sy in (-1.0, 1.0):
        _box_uv(bm, -0.10, sy * (WY1 + 0.03), pz0, pz1, 4.68, 0.06, TV_TEAL)
        _box_uv(bm, WX1 + 0.03, sy * 2.34, pz0, pz1, 0.06, 2.36, TV_TEAL)
        _box_uv(bm, 2.44, sy * 1.06, 0.0, PLINTH_Z, 0.18, 0.20, TV_CORAL)
        _box_uv(bm, 2.42, sy * 1.06, PLINTH_Z, PARA_Z0, 0.16, 0.18, TV_TEAL)
        _box_uv(bm, 2.51, sy * 1.06, 0.0, PARA_Z0, 0.04, 0.05, TV_CHR)
        _add_storefront_awning(bm, uv, sy)
        _box_uv(bm, 2.32, sy * (DOOR_Y + 0.03), 0.0, WIN_Z1, 0.16, 0.06, TV_CHR)
        for wz in (PLINTH_Z + 0.02, WIN_Z1 - 0.02):
            _box_uv(bm, 2.32, sy * 2.20, wz - 0.025, wz + 0.025, 0.16, 1.98, TV_CHR)
            _box_uv(bm, 1.35, sy * (WY1 + IY1) * 0.5, wz - 0.025, wz + 0.025, 1.24, 0.16, TV_CHR)
        for wy in (1.24, 2.20, 3.16):
            _box_uv(bm, 2.32, sy * wy, PLINTH_Z, WIN_Z1, 0.16, 0.05, TV_CHR)
        for wx in (0.77, 1.35, 1.93):
            _box_uv(bm, wx, sy * (WY1 + IY1) * 0.5, PLINTH_Z, WIN_Z1, 0.05, 0.16, TV_CHR)
        for b in ((-2.63, sy * 1.48, 1.72, 2.18, 0.14, 0.20, TV_SLT), (-2.68, sy * 1.48, 2.16, 2.22, 0.16, 0.24, TV_CHR),
                  (-2.68, sy * 1.48, 1.68, 1.73, 0.16, 0.24, TV_CHR), (-1.05, sy * 3.69, 1.15, 1.95, 0.90, 0.08, TV_CHR),
                  (-1.05, sy * 3.70, 1.20, 1.90, 0.80, 0.07, TV_SLT)):
            _box_uv(bm, *b)
        for lz in range(5):
            _box_uv(bm, -1.05, sy * 3.725, 1.28 + lz * 0.13, 1.315 + lz * 0.13, 0.78, 0.04, TV_TEAL)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            cx, cy = (WX0 + 0.14 if sx < 0 else WX1 - 0.14), sy * (WY1 - 0.14)
            _rounded_slab(bm, cx, cy, 0.18, 0.18, 0.10, PARA_Z1 - 0.08, PARA_Z1 + 0.04, TV_CHR, 4)
            _rounded_slab(bm, cx, cy, 0.255, 0.255, 0.14, PLINTH_Z - 0.02, PLINTH_Z + 0.04, TV_CHR, 4)
    _arch_pier_x(bm, 2.40, 2.84, 0.18, 2.58, 4.55, 0.12, TV_TEAL, 6)
    for ry, rz_top in ((-0.36, 4.38), (-0.09, 4.54), (0.09, 4.54), (0.36, 4.38)):
        _box_uv(bm, 2.84, ry, 2.62, rz_top, 0.04, 0.045, TV_CHR)
    for b in ((-2.61, 0.0, 0.0, 2.16, 0.10, 1.12, TV_CHR), (-2.62, 0.0, 0.04, 2.08, 0.08, 0.96, TV_TEAL),
              (-2.65, 0.0, 0.04, 0.28, 0.04, 0.92, TV_CHR), (-2.66, 0.34, 0.96, 1.16, 0.06, 0.05, TV_CHR),
              (-2.70, 0.0, 2.14, 2.22, 0.24, 1.26, TV_CORAL), (-2.02, -3.76, 1.88, 2.42, 0.72, 0.22, TV_SLT),
              (-2.02, -3.86, 1.94, 2.36, 0.62, 0.03, TV_CHR), (2.32, 0.0, 0.0, 0.028, 0.20, DOOR_Y * 2.0, TV_CHR),
              (2.32, 0.0, DOOR_H - 0.03, DOOR_H + 0.03, 0.16, DOOR_Y * 2.0, TV_CHR)):
        _box_uv(bm, *b)
    for vy in (-2.42, 2.42):
        _box_uv(bm, -2.61, vy, 1.12, 2.08, 0.08, 0.98, TV_CHR)
        _box_uv(bm, -2.62, vy, 1.18, 2.02, 0.07, 0.86, TV_SLT)
        for lz in range(6):
            _box_uv(bm, -2.645, vy, 1.26 + lz * 0.125, 1.295 + lz * 0.125, 0.04, 0.82, TV_TEAL)
    for ky in (-1.45, 0.05):
        _box_uv(bm, -0.75, ky, ROOF_Z + 0.27, ROOF_Z + 0.33, 1.30, 0.92, TV_CHR)
    for az in (ROOF_Z + 0.22, ROOF_Z + 0.38, ROOF_Z + 0.54):
        _box_uv(bm, -0.49, 1.65, az - 0.02, az + 0.02, 0.04, 0.58, TV_CHR)
    _add_sign_frame(bm)
    return _finalize("fuel_store_trim", bm, mat)


def _build_interior(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    for f in _box_uv(bm, (IX0 + IX1) * 0.5, 0.0, 0.0, FLOOR_Z, IX1 - IX0, IY1 - IY0, (0.02, 0.48), 0.02, 0.48):
        if f.normal.z > 0.9:
            for lp in f.loops:
                lp[uv].uv = (0.02 + ((lp.vert.co.x - IX0) / (IX1 - IX0)) * 0.46, 0.02 + ((lp.vert.co.y - IY0) / (IY1 - IY0)) * 0.46)
    for b in (
        (-1.20, 0.0, FLOOR_Z, 0.12, 0.60, 2.20, (0.64, 0.74)), (-1.20, 0.0, 0.12, 0.92, 0.62, 2.24, (0.88, 0.98)),
        (-0.885, 0.0, 0.72, 0.82, 0.02, 2.24, (0.76, 0.86)), (-1.20, 0.0, 0.92, 0.98, 0.70, 2.34, (0.88, 0.98)),
        (-1.16, 0.36, 0.98, 1.12, 0.34, 0.38, (0.52, 0.60)), (-1.22, 0.36, 1.12, 1.30, 0.22, 0.30, (0.76, 0.86)),
        (-0.75, 3.16, FLOOR_Z, 2.22, 2.60, 0.64, (0.64, 0.74)), (-0.30, -2.20, FLOOR_Z, 0.16, 1.90, 0.58, (0.64, 0.74)),
        (-0.30, -2.20, 1.54, 1.60, 1.92, 0.58, (0.88, 0.98)), (2.165, -1.25, 1.18, 1.52, 0.11, 0.26, (0.52, 0.60)),
        (2.095, -1.25, 1.32, 1.39, 0.03, 0.05, (0.76, 0.86)), (-2.395, 0.0, 1.10, 1.17, 0.05, 4.40, (0.76, 0.86)),
        (-2.395, 0.0, 1.17, 1.21, 0.055, 4.40, (0.64, 0.74)), (-2.39, 0.0, 1.46, 2.48, 0.06, 1.82, (0.64, 0.74)),
        (-2.385, 0.0, 2.48, 2.53, 0.08, 1.88, (0.76, 0.86)), (-2.39, -1.42, 1.48, 2.38, 0.06, 0.74, (0.64, 0.74)),
    ):
        _box_uv(bm, *b, 0.51, 0.58)
    for y0, y1, z0, z1, u0, u1, v0, v1 in ((-0.85, 0.85, 1.50, 2.44, 0.602, 0.992, 0.758, 0.992), (-1.73, -1.11, 1.52, 2.34, 0.602, 0.789, 0.508, 0.742)):
        q = bm.faces.new([bm.verts.new((-2.356, y, z)) for y, z in ((y0, z0), (y1, z0), (y1, z1), (y0, z1))])
        for lp, uvc in zip(q.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
            lp[uv].uv = uvc
    c_cy, c_cz, c_r = 1.42, 1.94, 0.34
    ring = [(c_cy + math.cos(2.0 * math.pi * i / 16) * c_r, c_cz + math.sin(2.0 * math.pi * i / 16) * c_r) for i in range(16)]
    vb, vf = [bm.verts.new((-2.415, y, z)) for y, z in ring], [bm.verts.new((-2.352, y, z)) for y, z in ring]
    _uv_band(bm, [bm.faces.new((vb[i], vb[(i + 1) % 16], vf[(i + 1) % 16], vf[i])) for i in range(16)], 0.76, 0.86, 0.51, 0.58)
    for lp in bm.faces.new(vf).loops:
        lp[uv].uv = (0.898 + ((lp.vert.co.y - c_cy) / (c_r * 2.08)) * 0.188, 0.625 + ((lp.vert.co.z - c_cz) / (c_r * 2.08)) * 0.234)
    for f in _box_uv(bm, -0.75, 2.82, 0.18, 2.08, 2.48, 0.04, (0.03, 0.47), 0.52, 0.98, 1.0):
        if f.normal.y < -0.9:
            for lp in f.loops:
                lp[uv].uv = (0.52 + ((lp.vert.co.x + 1.99) / 2.48) * 0.46, 0.03 + ((lp.vert.co.z - 0.18) / 1.90) * 0.44)
    for f in _box_uv(bm, -0.30, -2.20, 0.16, 1.54, 1.84, 0.50, (0.53, 0.97), 0.02, 0.48, 1.0):
        if abs(f.normal.y) > 0.9:
            for lp in f.loops:
                lp[uv].uv = (0.02 + ((lp.vert.co.x + 1.22) / 1.84) * 0.46, 0.53 + ((lp.vert.co.z - 0.16) / 1.38) * 0.44)
    return _finalize("fuel_store_interior", bm, mat)


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    for sy in (-1.0, 1.0):
        _box_uv(bm, 2.32, sy * 2.20, PLINTH_Z + 0.02, WIN_Z1 - 0.02, 0.02, 1.92, (0.0, 1.0))
        _box_uv(bm, 1.35, sy * (WY1 + IY1) * 0.5, PLINTH_Z + 0.02, WIN_Z1 - 0.02, 1.16, 0.02, (0.0, 1.0))
    _box_uv(bm, 2.32, 0.0, DOOR_H + 0.02, WIN_Z1 - 0.02, 0.02, DOOR_Y * 2.0, (0.0, 1.0))
    for ky in (-1.45, 0.05):
        _box_uv(bm, -0.75, ky, ROOF_Z + 0.30, ROOF_Z + 0.32, 1.16, 0.78, (0.0, 1.0))
    return _finalize("fuel_store_glass", bm, mat, do_vcol=False)


def _build_sign(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    hy, hz, pts = SIGN_FACE_HY, SIGN_FACE_HZ, rounded_rect_pts(SIGN_FACE_HY, SIGN_FACE_HZ, SIGN_R - 0.10, 8)
    f = bm.faces.new([bm.verts.new((SIGN_X + 0.215, y, SIGN_CZ + z)) for y, z in pts])
    for lp in f.loops:
        u = (lp.vert.co.y + hy) / (2.0 * hy)
        lp[uv].uv = (u, (lp.vert.co.z - (SIGN_CZ - hz)) / (2.0 * hz))
    return _finalize("fuel_store_sign", bm, mat, do_vcol=False, recalc=False)


def _build_lights(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    for cx in (-1.20, 0.85):
        for cy in (-2.05, 0.0, 2.05):
            _box_uv(bm, cx, cy, CEIL_Z - 0.03, CEIL_Z - 0.005, 0.90, 0.42, (0.05, 0.95), 0.05, 0.95)
    for cy in (-2.20, 0.0, 2.20):
        _box_uv(bm, 2.54, cy, PARA_Z0 - 0.015, PARA_Z0 + 0.005, 0.09, 1.45, (0.05, 0.95), 0.05, 0.95)
    for sy in (-1.0, 1.0):
        _box_uv(bm, -2.705, sy * 1.48, 1.75, 2.14, 0.03, 0.13, (0.05, 0.95), 0.05, 0.95)
    return _finalize("fuel_store_lights", bm, mat, do_vcol=False)


def _strip_lod1_dup_suffixes(glb_path: str) -> None:
    """Restore base mesh/node names stripped of Blender's .001 duplicate suffix in LOD1 GLB."""
    with open(glb_path, "rb") as fp:
        data = fp.read()
    magic, version, _total = struct.unpack_from("<III", data, 0)
    json_len, json_type = struct.unpack_from("<II", data, 12)
    assert magic == 0x46546C67 and json_type == 0x4E4F534A
    doc = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    for key in ("meshes", "nodes"):
        for item in doc.get(key, ()):
            if isinstance(item.get("name"), str):
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    raw = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((4 - (len(raw) % 4)) % 4)
    tail = data[20 + json_len :]
    header = struct.pack("<III", magic, version, 20 + len(raw) + len(tail))
    with open(glb_path, "wb") as fp:
        fp.write(header + struct.pack("<II", len(raw), json_type) + raw + tail)


def build_fuel_store(out_dir: str) -> None:
    """Build and export ``<out_dir>/fuel_store.glb`` and ``<out_dir>/fuel_store_lod1.glb``."""
    clear_scene()
    objs = [_build_walls(_build_walls_mat()), _build_trim(_build_trim_mat()), _build_interior(_build_interior_mat()),
            _build_glass(_build_glass_mat()), _build_sign(_build_sign_mat()), _build_lights(_build_lights_mat())]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "fuel_store.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    lod1_path = export_lod1_glb(out_path, ratio=0.35, min_tris=120)
    if lod1_path and os.path.exists(lod1_path):
        _strip_lod1_dup_suffixes(lod1_path)
    bmin, bmax = world_bounds(objs)
    print(f"FUEL_STORE | objs={[o.name for o in objs]} | mats={len(bpy.data.materials)} | tris={sum(tri_count(o) for o in objs)} | "
          f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | minZ={bmin[2]:.4f} maxZ={bmax[2]:.4f} | bytes={os.path.getsize(out_path):,}")


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build fuel_store.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])


if __name__ == "__main__":
    build_fuel_store(os.path.abspath(_parse_args().out_dir))
