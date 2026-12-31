"""Blender 5.3 builder for the 3-story Vice Coast Art Deco boutique hotel (deco_hotel.glb).

Front facade faces Blender +X (glTF +X / East). Exports 4 meshes & 4 ARM-occluded materials:
hotel_walls, hotel_trim, hotel_windows, hotel_sign (+ deco_hotel_lod1.glb via export_lod1_glb).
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
from mathutils import Matrix

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol, clear_scene,
    drop_unused_images, export_glb, export_lod1_glb, reground_z0, tri_count, world_bounds,
)
from lib.pbr_materials import apply_edge_split
from slices.skyline.deco_hotel_materials import (
    TV_BRASS, TV_CORAL, TV_CREAM, TV_METAL, TV_MINT, TV_TERRA,
    WV_CORAL, WV_CREAM, WV_MINT, WV_ROOF,
    build_hotel_sign_mat, build_hotel_trim_mat, build_hotel_walls_mat, build_hotel_windows_mat,
)

X_BACK, X_FRONT, HY = -4.48, 3.44, 5.72
CORNER_R, CORNER_SEGS, PLINTH_H = 1.62, 5, 0.44
PARA_TOP, ROOF_Z = 11.08, 10.06
LOBBY_X, LOBBY_HY, LOBBY_H = 2.40, 2.02, 3.30
SIGN_X0, SIGN_X1, SIGN_YC, SIGN_HALF_T, SIGN_Z0, SIGN_Z1 = 3.60, 4.74, 2.52, 0.13, 4.65, 8.55


def _front_rounded_pts(
    x0: float, x1: float, hy: float, r: float, segs: int = CORNER_SEGS, lobby_cut: tuple[float, float] | None = None
) -> list[tuple[float, float]]:
    ch = 0.34
    pts: list[tuple[float, float]] = [(x0 + ch, -hy), (x1 - r, -hy)]
    for i in range(segs + 1):
        a = -math.pi * 0.5 + (math.pi * 0.5) * (i / segs)
        pts.append((x1 - r + math.cos(a) * r, -hy + r + math.sin(a) * r))
    if lobby_cut is not None:
        lx, lhy = lobby_cut
        pts.extend([(x1, -lhy), (lx, -lhy), (lx, lhy), (x1, lhy)])
    for i in range(segs + 1):
        a = (math.pi * 0.5) * (i / segs)
        pts.append((x1 - r + math.cos(a) * r, hy - r + math.sin(a) * r))
    pts.extend([(x0 + ch, hy), (x0, hy - ch), (x0, -hy + ch)])
    return pts


def _corner_arc_pts(x1: float, hy: float, r: float, sy: float, segs: int = CORNER_SEGS) -> list[tuple[float, float]]:
    cy = sy * (hy - r)
    a0, a1 = (0.0, math.pi * 0.5) if sy > 0 else (-math.pi * 0.5, 0.0)
    return [(x1 - r + math.cos(a0 + (a1 - a0) * i / segs) * r, cy + math.sin(a0 + (a1 - a0) * i / segs) * r) for i in range(segs + 1)]


def _uv_band(bm: bmesh.types.BMesh, faces, vr: tuple[float, float], scale: float = 0.25) -> None:
    uv = bm.loops.layers.uv.verify()
    v0, span = vr[0], vr[1] - vr[0]
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for lp in f.loops:
            co = lp.vert.co
            u, v = (co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y))
            lp[uv].uv = ((u * scale) % 1.0, v0 + ((v * scale) % 1.0) * span)


def _box_uv(
    bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float,
    sx: float, sy: float, vr: tuple[float, float], scale: float = 0.26,
) -> None:
    xf = Matrix.Translation((cx, cy, (z0 + z1) * 0.5)) @ Matrix.Diagonal((sx, sy, z1 - z0, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    _uv_band(bm, [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)], vr, scale)


def _prism_uv(
    bm: bmesh.types.BMesh, pts: list[tuple[float, float]], z0: float, z1: float,
    vr: tuple[float, float], smooth_side: bool = True, scale: float = 0.24,
) -> None:
    vb, vt = [bm.verts.new((x, y, z0)) for x, y in pts], [bm.verts.new((x, y, z1)) for x, y in pts]
    sides = [bm.faces.new((vb[i], vb[(i + 1) % len(pts)], vt[(i + 1) % len(pts)], vt[i])) for i in range(len(pts))]
    _uv_band(bm, sides + [bm.faces.new(list(reversed(vb))), bm.faces.new(vt)], vr, scale)
    for f in sides:
        f.smooth = smooth_side


def _ring_uv(
    bm: bmesh.types.BMesh, outer_pts: list[tuple[float, float]], inner_pts: list[tuple[float, float]],
    z0: float, z1: float, vr: tuple[float, float], scale: float = 0.24,
) -> None:
    n = len(outer_pts)
    ob, ot = [bm.verts.new((x, y, z0)) for x, y in outer_pts], [bm.verts.new((x, y, z1)) for x, y in outer_pts]
    ib, it = [bm.verts.new((x, y, z0)) for x, y in inner_pts], [bm.verts.new((x, y, z1)) for x, y in inner_pts]
    faces = [
        bm.faces.new(q) for i in range(n) for j in ((i + 1) % n,)
        for q in ((ob[i], ob[j], ot[j], ot[i]), (ib[j], ib[i], it[i], it[j]), (ot[i], ot[j], it[j], it[i]), (ib[i], ib[j], ob[j], ob[i]))
    ]
    _uv_band(bm, faces, vr, scale)
    for f in faces:
        f.smooth = abs(f.normal.z) < 0.5


def _arc_band(
    bm: bmesh.types.BMesh, pts: list[tuple[float, float]], z0: float, z1: float,
    thickness: float, x_cx: float, y_cx: float, vr: tuple[float, float],
) -> None:
    out_pts = []
    for px, py in pts:
        dx, dy = px - x_cx, py - y_cx
        ln = max(1e-5, math.hypot(dx, dy))
        out_pts.append((px + dx / ln * thickness, py + dy / ln * thickness))
    ib, it = [bm.verts.new((x, y, z0)) for x, y in pts], [bm.verts.new((x, y, z1)) for x, y in pts]
    ob, ot = [bm.verts.new((x, y, z0)) for x, y in out_pts], [bm.verts.new((x, y, z1)) for x, y in out_pts]
    faces = [
        bm.faces.new(q) for i in range(len(pts) - 1)
        for q in ((ob[i], ob[i + 1], ot[i + 1], ot[i]), (it[i], it[i + 1], ib[i + 1], ib[i]),
                  (ot[i], ot[i + 1], it[i + 1], it[i]), (ib[i], ib[i + 1], ob[i + 1], ob[i]))
    ]
    faces.extend([bm.faces.new((ib[0], ob[0], ot[0], it[0])), bm.faces.new((ob[-1], ib[-1], it[-1], ot[-1]))])
    _uv_band(bm, faces, vr, 0.28)
    for f in faces:
        f.smooth = abs(f.normal.z) < 0.5


def _cylinder_uv(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float, r: float, segs: int, vr: tuple[float, float]) -> None:
    _prism_uv(bm, [(cx + math.cos(2 * math.pi * i / segs) * r, cy + math.sin(2 * math.pi * i / segs) * r) for i in range(segs)], z0, z1, vr, True, 0.35)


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
        bake_ao_cavity_height_vcol(obj, samples=10, attr_name="Col", distance=1.10)
        soften_vcol(obj, ao_floor=0.89, ao_blend=0.16, curv_blend=0.14, height_floor=0.66)
    return obj


def _build_walls(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Ground floor carved with a TRUE physically recessed 1.04 m deep lobby alcove on +X.
    _prism_uv(bm, _front_rounded_pts(X_BACK, X_FRONT, HY, CORNER_R, lobby_cut=(LOBBY_X, LOBBY_HY)), PLINTH_H, LOBBY_H, WV_CORAL)
    outer = _front_rounded_pts(X_BACK, X_FRONT, HY, CORNER_R)
    inner = _front_rounded_pts(X_BACK + 0.34, X_FRONT - 0.34, HY - 0.34, CORNER_R - 0.28)
    _prism_uv(bm, outer, LOBBY_H - 0.02, ROOF_Z, WV_CORAL)
    _ring_uv(bm, outer, inner, ROOF_Z - 0.04, PARA_TOP, WV_CORAL)
    _prism_uv(bm, inner, ROOF_Z - 0.08, ROOF_Z + 0.04, WV_ROOF, smooth_side=False, scale=0.22)

    for sy in (-1.0, 1.0):
        _cylinder_uv(bm, X_FRONT - CORNER_R, sy * (HY - CORNER_R), PLINTH_H, PARA_TOP + 0.14, CORNER_R + 0.04, 14, WV_CREAM)
        _box_uv(bm, X_BACK - 0.06, sy * 3.85, PLINTH_H, PARA_TOP, 0.14, 0.72, WV_MINT)
        _box_uv(bm, -0.80, sy * (HY + 0.06), PLINTH_H, PARA_TOP, 0.78, 0.14, WV_CREAM)
        _box_uv(bm, (LOBBY_X + X_FRONT) * 0.5, sy * (LOBBY_HY + 0.02), PLINTH_H, LOBBY_H, X_FRONT - LOBBY_X, 0.06, WV_CREAM)
    _box_uv(bm, X_FRONT + 0.03, 0.0, LOBBY_H + 0.18, PARA_TOP + 0.30, 0.16, LOBBY_HY * 2.0 + 0.12, WV_MINT)
    # Stepped Art Deco center parapet tower + rear central stair bay + roof penthouses.
    for cx, z0, z1, sx, sy, vr in (
        (X_FRONT - 0.65, PARA_TOP - 0.06, 11.74, 1.72, 4.90, WV_CORAL),
        (X_FRONT - 0.52, 11.68, 12.22, 1.56, 3.25, WV_CREAM),
        (X_FRONT - 0.44, 12.16, 12.50, 1.40, 1.66, WV_MINT),
        (X_BACK - 0.10, PLINTH_H, PARA_TOP + 0.10, 0.22, 3.40, WV_CREAM),
    ):
        _box_uv(bm, cx, 0.0, z0, z1, sx, sy, vr)
    _box_uv(bm, -1.80, -1.45, ROOF_Z + 0.02, ROOF_Z + 1.38, 2.50, 2.60, WV_CREAM)
    _box_uv(bm, -1.80, 2.15, ROOF_Z + 0.02, ROOF_Z + 0.72, 1.65, 1.85, WV_ROOF)
    return _finalize("hotel_walls", bm, mat)


def _add_window_frame(bm: bmesh.types.BMesh, pos: tuple[float, float, float], axis: str, sign: float, w: float, h: float, mullions: int = 1) -> None:
    px, py, pz = pos
    z0, z1 = pz - h * 0.5, pz + h * 0.5
    if axis == "x":
        _box_uv(bm, px + sign * 0.04, py, z0 - 0.05, z0 + 0.02, 0.18, w + 0.18, TV_CREAM)
        _box_uv(bm, px + sign * 0.02, py, z1 - 0.03, z1 + 0.04, 0.14, w + 0.12, TV_METAL)
        for sy in (-1.0, 1.0):
            _box_uv(bm, px + sign * 0.02, py + sy * (w * 0.5 + 0.02), z0, z1, 0.14, 0.06, TV_METAL)
        for m in range(1, mullions + 1):
            _box_uv(bm, px + sign * 0.01, py - w * 0.5 + (w * m) / (mullions + 1), z0, z1, 0.10, 0.04, TV_METAL)
        _box_uv(bm, px + sign * 0.01, py, pz - 0.02, pz + 0.02, 0.10, w, TV_METAL)
    else:
        _box_uv(bm, px, py + sign * 0.04, z0 - 0.05, z0 + 0.02, w + 0.18, 0.18, TV_CREAM)
        _box_uv(bm, px, py + sign * 0.02, z1 - 0.03, z1 + 0.04, w + 0.12, 0.14, TV_METAL)
        for sx in (-1.0, 1.0):
            _box_uv(bm, px + sx * (w * 0.5 + 0.02), py + sign * 0.02, z0, z1, 0.06, 0.14, TV_METAL)
        for m in range(1, mullions + 1):
            _box_uv(bm, px - w * 0.5 + (w * m) / (mullions + 1), py + sign * 0.01, z0, z1, 0.04, 0.10, TV_METAL)
        _box_uv(bm, px, py + sign * 0.01, pz - 0.02, pz + 0.02, w, 0.10, TV_METAL)


def _add_porthole_ring(bm: bmesh.types.BMesh, px: float, py: float, pz: float, r: float, segs: int = 12) -> None:
    p_out = [(py + math.cos(2 * math.pi * i / segs) * (r + 0.09), pz + math.sin(2 * math.pi * i / segs) * (r + 0.09)) for i in range(segs)]
    p_in = [(py + math.cos(2 * math.pi * i / segs) * r, pz + math.sin(2 * math.pi * i / segs) * r) for i in range(segs)]
    ob, ot = [bm.verts.new((px - 0.04, y, z)) for y, z in p_out], [bm.verts.new((px + 0.10, y, z)) for y, z in p_out]
    ib, it = [bm.verts.new((px - 0.04, y, z)) for y, z in p_in], [bm.verts.new((px + 0.10, y, z)) for y, z in p_in]
    faces = [
        bm.faces.new(q) for i in range(segs) for j in ((i + 1) % segs,)
        for q in ((ob[i], ot[i], ot[j], ob[j]), (ib[j], it[j], it[i], ib[i]), (ot[i], it[i], it[j], ot[j]), (ib[i], ob[i], ob[j], ib[j]))
    ]
    _uv_band(bm, faces, TV_BRASS, 0.45)
    for f in faces:
        f.smooth = abs(f.normal.x) < 0.5


def _build_trim(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    _prism_uv(bm, _front_rounded_pts(X_BACK - 0.12, X_FRONT + 0.12, HY + 0.12, CORNER_R + 0.12), 0.0, PLINTH_H + 0.02, TV_TERRA, True, 0.32)
    _box_uv(bm, X_FRONT + 0.34, 0.0, 0.0, 0.22, 0.68, 4.65, TV_TERRA, 0.34)
    _box_uv(bm, (LOBBY_X + X_FRONT + 0.32) * 0.5, 0.0, 0.22, PLINTH_H, X_FRONT - LOBBY_X + 0.34, 4.18, TV_TERRA, 0.34)
    _box_uv(bm, X_BACK - 0.42, 0.0, 0.0, PLINTH_H, 0.62, 1.85, TV_TERRA, 0.34)
    _ring_uv(bm, _front_rounded_pts(X_BACK - 0.06, X_FRONT + 0.06, HY + 0.06, CORNER_R + 0.06),
             _front_rounded_pts(X_BACK + 0.08, X_FRONT - 0.08, HY - 0.08, CORNER_R - 0.08), PARA_TOP - 0.02, PARA_TOP + 0.14, TV_CREAM)

    for z_brow in (3.26, 6.46, 9.66):
        for sy in (-1.0, 1.0):
            _arc_band(bm, _corner_arc_pts(X_FRONT + 0.02, HY + 0.02, CORNER_R + 0.02, sy), z_brow, z_brow + 0.14, 0.46, X_FRONT - CORNER_R, sy * (HY - CORNER_R), TV_MINT)
            _arc_band(bm, _corner_arc_pts(X_FRONT + 0.04, HY + 0.04, CORNER_R + 0.04, sy), z_brow + 0.14, z_brow + 0.20, 0.48, X_FRONT - CORNER_R, sy * (HY - CORNER_R), TV_CREAM)
            _box_uv(bm, -0.70, sy * (HY + 0.22), z_brow, z_brow + 0.14, 6.20, 0.48, TV_MINT)
            _box_uv(bm, -0.70, sy * (HY + 0.24), z_brow + 0.14, z_brow + 0.20, 6.24, 0.50, TV_CREAM)
        if z_brow > 4.0:
            _box_uv(bm, X_FRONT + 0.22, 0.0, z_brow, z_brow + 0.14, 0.46, 4.40, TV_MINT)
            _box_uv(bm, X_FRONT + 0.24, 0.0, z_brow + 0.14, z_brow + 0.20, 0.48, 4.44, TV_CREAM)
            _box_uv(bm, X_BACK - 0.20, 0.0, z_brow, z_brow + 0.12, 0.42, 8.80, TV_MINT)

    for z_sp in (3.86, 7.06, 10.30):
        for dz, vr in ((0.0, TV_MINT), (0.17, TV_CORAL), (0.34, TV_CREAM)):
            _prism_uv(bm, _front_rounded_pts(X_BACK - 0.08, X_FRONT + 0.09, HY + 0.09, CORNER_R + 0.09), z_sp + dz, z_sp + dz + 0.095, vr, True)

    for z0, z1, ext, hy, r, vr in ((3.22, 3.36, 1.12, 2.38, 0.72, TV_MINT), (3.36, 3.46, 1.16, 2.42, 0.74, TV_CORAL), (3.46, 3.55, 1.18, 2.44, 0.75, TV_BRASS)):
        _prism_uv(bm, _front_rounded_pts(X_FRONT - 0.24, X_FRONT + ext, hy, r, segs=4), z0, z1, vr, True)
    for sy in (-1.0, 1.0):
        _cylinder_uv(bm, X_FRONT + 0.56, sy * 1.92, 0.22, 3.22, 0.16, 10, TV_MINT)
        _cylinder_uv(bm, X_FRONT + 0.56, sy * 1.92, 0.22, 0.48, 0.21, 10, TV_BRASS)
        _cylinder_uv(bm, X_FRONT + 0.56, sy * 1.92, 3.06, 3.24, 0.21, 10, TV_BRASS)
        py = sy * 2.12
        _box_uv(bm, X_FRONT + 0.09, py, PLINTH_H, 11.88, 0.26, 0.34, TV_CREAM)
        _box_uv(bm, X_FRONT + 0.20, py, PLINTH_H, 11.98, 0.08, 0.14, TV_MINT)
        _box_uv(bm, X_FRONT + 0.23, py, 3.55, 12.10, 0.05, 0.06, TV_BRASS)
        _box_uv(bm, LOBBY_X + 0.18, sy * 1.05, PLINTH_H, 2.90, 0.16, 0.12, TV_BRASS)
        _box_uv(bm, LOBBY_X + 0.20, sy * 0.24, 1.36, 1.44, 0.08, 0.34, TV_BRASS)
        _box_uv(bm, X_FRONT + 0.12, sy * 2.16, 2.02, 2.52, 0.12, 0.14, TV_BRASS)
    # Recessed lobby brass doorway frame, transom rail, and center mullion.
    _box_uv(bm, LOBBY_X + 0.16, 0.0, 2.66, 2.76, 0.16, 3.92, TV_BRASS)
    _box_uv(bm, LOBBY_X + 0.16, 0.0, 2.86, 2.96, 0.16, 3.92, TV_CREAM)
    _box_uv(bm, LOBBY_X + 0.16, 0.0, PLINTH_H, 2.72, 0.14, 0.09, TV_BRASS)
    for sy in (-1.0, 1.0):
        _box_uv(bm, LOBBY_X + 0.16, sy * 1.92, PLINTH_H, 2.92, 0.16, 0.12, TV_BRASS)
    for dy, z_top in ((-0.46, 12.46), (0.0, 12.60), (0.46, 12.46)):
        _box_uv(bm, X_FRONT + 0.26, dy, 10.90, z_top, 0.16, 0.09, TV_BRASS)
    for cx, z0, z1, sx, sy, vr in ((X_FRONT - 0.65, 11.72, 11.80, 1.80, 5.02, TV_MINT), (X_FRONT - 0.52, 12.20, 12.28, 1.64, 3.36, TV_BRASS), (X_FRONT - 0.44, 12.48, 12.56, 1.48, 1.76, TV_MINT)):
        _box_uv(bm, cx, 0.0, z0, z1, sx, sy, vr)

    for zc in (2.16, 5.30, 8.50):
        for wy in (-3.28, 3.28):
            _add_window_frame(bm, (X_FRONT + 0.02, wy, zc), "x", 1.0, 1.38, 1.78, 1)
        if zc > 3.5:
            _add_window_frame(bm, (X_FRONT + 0.13, 0.0, zc), "x", 1.0, 2.16, 1.92, 2)
        for sy in (-1.0, 1.0):
            for wx in (-2.95, -0.75, 1.35):
                _add_window_frame(bm, (wx, sy * (HY + 0.02), zc), "y", sy, 1.42, 1.72, 1)
        for wy in (-3.75, -1.20, 1.20, 3.75):
            _add_window_frame(bm, (X_BACK - 0.22 if abs(wy) < 1.5 else X_BACK - 0.02, wy, zc), "x", -1.0, 1.38, 1.66, 1)

    for sy in (-1.0, 1.0):
        cx, cy = X_FRONT - CORNER_R, sy * (HY - CORNER_R)
        a0, a1 = (math.radians(12.0), math.radians(78.0)) if sy > 0 else (math.radians(-78.0), math.radians(-12.0))
        arc_r = CORNER_R + 0.07
        for zc in (2.16, 5.30, 8.50):
            pts = [(cx + math.cos(a0 + (a1 - a0) * i / 6) * arc_r, cy + math.sin(a0 + (a1 - a0) * i / 6) * arc_r) for i in range(7)]
            _arc_band(bm, pts, zc - 0.88, zc - 0.80, 0.10, cx, cy, TV_CREAM)
            _arc_band(bm, pts, zc + 0.80, zc + 0.88, 0.08, cx, cy, TV_METAL)
            for k in (0, 2, 4, 6):
                _box_uv(bm, pts[k][0], pts[k][1], zc - 0.82, zc + 0.82, 0.06, 0.06, TV_METAL)
    for zc in (5.30, 8.50):
        for sy in (-1.0, 1.0):
            _add_porthole_ring(bm, X_FRONT + 0.11, sy * 1.60, zc, 0.30, 12)
    _box_uv(bm, -1.80, -1.45, ROOF_Z + 1.36, ROOF_Z + 1.44, 2.62, 2.72, TV_MINT)
    _box_uv(bm, -0.52, -1.45, ROOF_Z + 0.42, ROOF_Z + 1.02, 0.12, 1.24, TV_METAL)
    _box_uv(bm, X_BACK - 0.22, 0.0, PLINTH_H, 2.48, 0.14, 1.22, TV_METAL)
    _box_uv(bm, X_BACK - 0.26, 0.0, 2.46, 2.58, 0.32, 1.46, TV_CREAM)
    for az in (5.52, 7.68):
        _box_uv(bm, (X_FRONT + SIGN_X0 + 0.08) * 0.5, SIGN_YC, az - 0.07, az + 0.07, SIGN_X0 - X_FRONT + 0.24, 0.14, TV_METAL)
    return _finalize("hotel_trim", bm, mat)


def _add_win_quad(bm: bmesh.types.BMesh, verts: list[tuple[float, float, float]], cell_idx: int) -> None:
    uv = bm.loops.layers.uv.verify()
    r, c = divmod(cell_idx % 16, 4)
    u0, u1 = c * 0.25 + 0.015, (c + 1) * 0.25 - 0.015
    v0, v1 = (3 - r) * 0.25 + 0.015, (4 - r) * 0.25 - 0.015
    f = bm.faces.new([bm.verts.new(p) for p in verts])
    for lp, uvc in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        lp[uv].uv = uvc


def _build_windows(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Glowing recessed lobby entrance doors, sidelights, and transom glass (cell 15).
    for y0, y1, z0, z1 in ((-1.02, 1.02, PLINTH_H + 0.04, 2.66), (-1.88, -1.10, PLINTH_H + 0.04, 2.66),
                           (1.10, 1.88, PLINTH_H + 0.04, 2.66), (-1.88, 1.88, 2.74, 3.16)):
        _add_win_quad(bm, [(LOBBY_X + 0.08, y0, z0), (LOBBY_X + 0.08, y1, z0), (LOBBY_X + 0.08, y1, z1), (LOBBY_X + 0.08, y0, z1)], 15)
    cell = 0
    for zc in (2.16, 5.30, 8.50):
        z0, z1 = zc - 0.88, zc + 0.88
        for wy in (-3.28, 3.28):
            _add_win_quad(bm, [(X_FRONT + 0.025, wy - 0.68, z0), (X_FRONT + 0.025, wy + 0.68, z0), (X_FRONT + 0.025, wy + 0.68, z1), (X_FRONT + 0.025, wy - 0.68, z1)], cell)
            cell += 1
        if zc > 3.5:
            _add_win_quad(bm, [(X_FRONT + 0.125, -1.06, z0 - 0.06), (X_FRONT + 0.125, 1.06, z0 - 0.06), (X_FRONT + 0.125, 1.06, z1 + 0.06), (X_FRONT + 0.125, -1.06, z1 + 0.06)], cell)
            cell += 1
        for sy in (-1.0, 1.0):
            yw = sy * (HY + 0.025)
            for wx in (-2.95, -0.75, 1.35):
                pts = [(wx - 0.70, yw, z0), (wx + 0.70, yw, z0), (wx + 0.70, yw, z1), (wx - 0.70, yw, z1)]
                _add_win_quad(bm, pts if sy < 0 else list(reversed(pts)), cell)
                cell += 1
        for wy in (-3.75, -1.20, 1.20, 3.75):
            bx = X_BACK - 0.225 if abs(wy) < 1.5 else X_BACK - 0.025
            _add_win_quad(bm, [(bx, wy + 0.68, z0), (bx, wy - 0.68, z0), (bx, wy - 0.68, z1), (bx, wy + 0.68, z1)], cell)
            cell += 1
    for sy in (-1.0, 1.0):
        cx, cy = X_FRONT - CORNER_R, sy * (HY - CORNER_R)
        a0, a1 = (math.radians(12.0), math.radians(78.0)) if sy > 0 else (math.radians(-78.0), math.radians(-12.0))
        arc_r = CORNER_R + 0.08
        for zc in (2.16, 5.30, 8.50):
            for seg in range(3):
                g0, g1 = a0 + (a1 - a0) * seg / 3.0, a0 + (a1 - a0) * (seg + 1) / 3.0
                p0, p1 = (cx + math.cos(g0) * arc_r, cy + math.sin(g0) * arc_r), (cx + math.cos(g1) * arc_r, cy + math.sin(g1) * arc_r)
                _add_win_quad(bm, [(p0[0], p0[1], zc - 0.80), (p1[0], p1[1], zc - 0.80), (p1[0], p1[1], zc + 0.80), (p0[0], p0[1], zc + 0.80)], cell)
                cell += 1
    uv = bm.loops.layers.uv.verify()
    for zc in (5.30, 8.50):
        for sy in (-1.0, 1.0):
            py, pz, r = sy * 1.60, zc, 0.30
            f = bm.faces.new([bm.verts.new((X_FRONT + 0.13, py + math.cos(2 * math.pi * i / 12) * r, pz + math.sin(2 * math.pi * i / 12) * r)) for i in range(12)])
            for lp in f.loops:
                lp[uv].uv = (0.875 + ((lp.vert.co.y - py) / (r * 2.2)) * 0.22, 0.125 + ((lp.vert.co.z - pz) / (r * 2.2)) * 0.22)
    obj = _finalize("hotel_windows", bm, mat, do_vcol=False, recalc=False)
    for poly in obj.data.polygons:
        poly.use_smooth = False
    apply_edge_split(obj, angle_deg=18.0)
    obj.data.update()
    return obj


def _pill_profile_xz(x0: float, x1: float, z0: float, z1: float, r: float, segs: int = 5) -> list[tuple[float, float]]:
    rr = min(r, (x1 - x0) * 0.48, (z1 - z0) * 0.48)
    corners = ((x1 - rr, z0 + rr, -math.pi * 0.5), (x1 - rr, z1 - rr, 0.0), (x0 + rr, z1 - rr, math.pi * 0.5), (x0 + rr, z0 + rr, math.pi))
    return [(cx + math.cos(a + math.pi * 0.5 * i / segs) * rr, cy + math.sin(a + math.pi * 0.5 * i / segs) * rr) for cx, cy, a in corners for i in range(segs + 1)]


def _build_sign(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    pts = _pill_profile_xz(SIGN_X0, SIGN_X1, SIGN_Z0, SIGN_Z1, 0.48, segs=5)
    y_neg, y_pos = SIGN_YC - SIGN_HALF_T, SIGN_YC + SIGN_HALF_T
    vn, vp = [bm.verts.new((x, y_neg, z)) for x, z in pts], [bm.verts.new((x, y_pos, z)) for x, z in pts]
    sides = [bm.faces.new((vn[i], vp[i], vp[(i + 1) % len(pts)], vn[(i + 1) % len(pts)])) for i in range(len(pts))]
    for f in sides + [bm.faces.new(vn), bm.faces.new(list(reversed(vp)))]:
        f.smooth = f in sides
        for lp in f.loops:
            lp[uv].uv = (0.02, 0.98)
    dx, dz = SIGN_X1 - SIGN_X0, SIGN_Z1 - SIGN_Z0
    for lp in bm.faces.new([bm.verts.new((x, y_pos + 0.012, z)) for x, z in reversed(pts)]).loops:
        lp[uv].uv = ((SIGN_X1 - lp.vert.co.x) / dx, (lp.vert.co.z - SIGN_Z0) / dz)
    for lp in bm.faces.new([bm.verts.new((x, y_neg - 0.012, z)) for x, z in pts]).loops:
        lp[uv].uv = ((lp.vert.co.x - SIGN_X0) / dx, (lp.vert.co.z - SIGN_Z0) / dz)
    return _finalize("hotel_sign", bm, mat, do_vcol=False, recalc=False)


def _strip_lod1_suffixes(glb_path: str) -> None:
    """Remove Blender duplicate '.001' suffixes from LOD1 mesh and node names inside the GLB JSON."""
    with open(glb_path, "rb") as fp:
        raw = fp.read()
    jlen, jtype = struct.unpack_from("<II", raw, 12)
    doc = json.loads(raw[20 : 20 + jlen].decode("utf-8").rstrip(" \x00"))
    for key in ("meshes", "nodes"):
        for item in doc.get(key, ()):
            if "name" in item:
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    jbytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(jbytes) % 4)) % 4
    jbytes += b" " * pad
    rest = raw[20 + jlen :]
    header = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(jbytes) + len(rest))
    with open(glb_path, "wb") as fp:
        fp.write(header + struct.pack("<II", len(jbytes), jtype) + jbytes + rest)


def build_deco_hotel(out_dir: str) -> None:
    """Build and export ``<out_dir>/deco_hotel.glb`` + ``deco_hotel_lod1.glb``."""
    clear_scene()
    objs = [_build_walls(build_hotel_walls_mat()), _build_trim(build_hotel_trim_mat()),
            _build_windows(build_hotel_windows_mat()), _build_sign(build_hotel_sign_mat())]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "deco_hotel.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    lod1_path = export_lod1_glb(out_path, ratio=0.35, min_tris=180)
    if lod1_path:
        _strip_lod1_suffixes(lod1_path)
    bmin, bmax = world_bounds(objs)
    print(f"DECO_HOTEL | objs={[o.name for o in objs]} | mats={len(bpy.data.materials)} | tris={sum(tri_count(o) for o in objs)} | "
          f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | minZ={bmin[2]:.4f} maxZ={bmax[2]:.4f} | bytes={os.path.getsize(out_path):,}")


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build deco_hotel.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])


if __name__ == "__main__":
    build_deco_hotel(os.path.abspath(_parse_args().out_dir))
