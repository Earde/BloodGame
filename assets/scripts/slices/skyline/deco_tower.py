"""Blender 5.3 builder for the 5-story stepped Miami Art Deco tower (deco_tower.glb).

Front facade faces +X East (Blender Z-up -> glTF Y-up).
Target glTF bounds: widthX~11.5m, lengthZ=14.0m (Blender Y), heightY~21.4m (Blender Z), minY=0.0.
Exports 4 meshes: tower_walls, tower_trim, tower_windows, tower_crown_glow + deco_tower_lod1.glb.
"""

from __future__ import annotations

import math
import os
import sys

import bmesh
import bpy
import mathutils

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import soften_vcol
from lib.blender_utils import (
    apply_bevel_and_weighted_normals,
    bake_ao_cavity_height_vcol,
    clear_scene,
    drop_unused_images,
    export_glb,
    reground_z0,
    tri_count,
    world_bounds,
)
from slices.skyline.deco_tower_materials import (
    build_tower_crown_glow_mat,
    build_tower_trim_mat,
    build_tower_walls_mat,
    build_tower_windows_mat,
)

# Atlas V bands (top-down UV, flip_y=False)
WALL_CREAM, WALL_MINT = (0.04, 0.46), (0.54, 0.96)
TRIM_TERRAZZO, TRIM_BRASS = (0.03, 0.22), (0.28, 0.47)
TRIM_MINT, TRIM_CORAL = (0.53, 0.72), (0.78, 0.97)

# Floor heights (Z-up)
Z_PLINTH, Z_F1, Z_F2, Z_F3 = 0.45, 3.80, 7.20, 10.60
Z_F4, Z_F5, Z_CROWN1, Z_CROWN2, Z_APEX = 14.00, 17.30, 18.60, 19.50, 21.40


def _ensure_uv(bm: bmesh.types.BMesh):
    return bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")


def _add_band_box(
    bm: bmesh.types.BMesh, cx: float, cy: float, cz: float,
    sx: float, sy: float, sz: float, v_band: tuple[float, float],
    u_scale: float = 0.20, rot_z: float = 0.0,
) -> None:
    xf = mathutils.Matrix.Translation((cx, cy, cz))
    if abs(rot_z) > 1e-6:
        xf = xf @ mathutils.Matrix.Rotation(rot_z, 4, "Z")
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((sx, sy, sz, 1.0)))
    vset = set(res["verts"])
    faces = [f for f in {fc for v in vset for fc in v.link_faces} if all(v in vset for v in f.verts)]
    uv = _ensure_uv(bm)
    v0, vh = v_band[0], v_band[1] - v_band[0]
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        if nz >= nx and nz >= ny:
            ys = [l.vert.co.y for l in f.loops]
            lo_x = min(l.vert.co.x for l in f.loops)
            lo_y, span_y = min(ys), max(1e-4, max(ys) - min(ys))
            for l in f.loops:
                l[uv].uv = ((l.vert.co.x - lo_x) * u_scale, v0 + ((l.vert.co.y - lo_y) / span_y) * vh)
        else:
            zs = [l.vert.co.z for l in f.loops]
            lo_z, span_z = min(zs), max(1e-4, max(zs) - min(zs))
            for l in f.loops:
                coord = l.vert.co.y if nx >= ny else l.vert.co.x
                vn = max(0.0, min(1.0, (l.vert.co.z - lo_z) / span_z))
                l[uv].uv = (coord * u_scale, v0 + vn * vh)


def _add_window_quad(
    bm: bmesh.types.BMesh, center: tuple[float, float, float],
    width: float, height: float, axis: str, sign: float,
    col_start: int, row_start: int, cols_span: float = 1.0,
    rows_span: float = 1.0, depth: float = 0.08,
) -> None:
    """Create a shallow recessed window block mapped upright into the 8x6 window atlas."""
    cx, cy, cz = center
    hw, hh = width * 0.5, height * 0.5
    sx, sy, sz = (depth, width, height) if axis == "X" else (width, depth, height)
    _ = sign
    xf = mathutils.Matrix.Translation((cx, cy, cz)) @ mathutils.Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vset = set(res["verts"])
    faces = [f for f in {fc for v in vset for fc in v.link_faces} if all(v in vset for v in f.verts)]
    uv = _ensure_uv(bm)
    u0, u1 = (col_start % 8) / 8.0, (col_start % 8) / 8.0 + cols_span / 8.0
    v_top = 1.0 - (row_start % 6) / 6.0
    v_bot = v_top - rows_span / 6.0
    for f in faces:
        is_front = (axis == "X" and abs(f.normal.x) > 0.7) or (axis == "Y" and abs(f.normal.y) > 0.7)
        for l in f.loops:
            co = l.vert.co
            if is_front:
                tu = ((co.y - (cy - hw)) / max(1e-4, width)) if axis == "X" else ((co.x - (cx - hw)) / max(1e-4, width))
                if (axis == "X" and f.normal.x < 0) or (axis == "Y" and f.normal.y > 0):
                    tu = 1.0 - tu
                tv = (co.z - (cz - hh)) / max(1e-4, height)
                l[uv].uv = (u0 + max(0.0, min(1.0, tu)) * (u1 - u0), v_bot + max(0.0, min(1.0, tv)) * (v_top - v_bot))
            else:
                l[uv].uv = (0.002, 0.998)


def _add_window_with_frame(
    bm_trim: bmesh.types.BMesh, bm_win: bmesh.types.BMesh,
    center: tuple[float, float, float], width: float, height: float,
    axis: str, sign: float, col_i: int, row_i: int, cols_span: float = 1.0,
) -> None:
    cx, cy, cz = center
    hw, hh, off = width * 0.5, height * 0.5, 0.045 * sign
    if axis == "X":
        _add_window_quad(bm_win, (cx + 0.01 * sign, cy, cz), width, height, "X", sign, col_i, row_i, cols_span, 1.0, 0.06)
        _add_band_box(bm_trim, cx + off * 2.2, cy, cz - hh - 0.055, 0.22, width + 0.24, 0.11, TRIM_TERRAZZO, 0.28)
        _add_band_box(bm_trim, cx + off * 1.4, cy, cz + hh + 0.045, 0.12, width + 0.14, 0.08, TRIM_BRASS, 0.35)
        for sy in (-hw - 0.04, hw + 0.04):
            _add_band_box(bm_trim, cx + off * 1.3, cy + sy, cz, 0.10, 0.08, height + 0.10, TRIM_BRASS, 0.35)
    else:
        _add_window_quad(bm_win, (cx, cy + 0.01 * sign, cz), width, height, "Y", sign, col_i, row_i, cols_span, 1.0, 0.06)
        _add_band_box(bm_trim, cx, cy + off * 2.2, cz - hh - 0.055, width + 0.24, 0.22, 0.11, TRIM_TERRAZZO, 0.28)
        _add_band_box(bm_trim, cx, cy + off * 1.4, cz + hh + 0.045, width + 0.14, 0.12, 0.08, TRIM_BRASS, 0.35)
        for sx in (-hw - 0.04, hw + 0.04):
            _add_band_box(bm_trim, cx + sx, cy + off * 1.3, cz, 0.08, 0.10, height + 0.10, TRIM_BRASS, 0.35)


def _add_eyebrow_ring(bm_t, hx: float, hy: float, z: float, proj_e: float, proj_s: float, thick: float = 0.22) -> None:
    e_x, w_x, ny = hx + proj_e, hx + proj_s, hy + proj_s
    ox, sx, sy = (e_x - w_x) * 0.5, e_x + w_x, ny * 2.0
    _add_band_box(bm_t, ox, 0.0, z, sx, sy, thick, TRIM_MINT, 0.16)
    _add_band_box(bm_t, ox, 0.0, z + 0.03, sx + 0.06, sy + 0.06, 0.085, TRIM_CORAL, 0.22)
    _add_band_box(bm_t, ox, 0.0, z - thick * 0.5 - 0.03, sx - 0.10, sy - 0.10, 0.06, TRIM_CORAL, 0.22)


def _add_parapet(bm_w, bm_t, hx: float, hy: float, z_base: float, height: float, wall_band: tuple[float, float], thick: float = 0.26) -> None:
    cz, cz_cap, cb_z = z_base + height * 0.5, z_base + height + 0.045, z_base + height * 0.58
    _add_band_box(bm_w, hx - thick * 0.5, 0.0, cz, thick, hy * 2.0, height, wall_band, 0.16)
    _add_band_box(bm_w, -hx + thick * 0.5, 0.0, cz, thick, hy * 2.0, height, wall_band, 0.16)
    _add_band_box(bm_w, 0.0, hy - thick * 0.5, cz, (hx - thick) * 2.0, thick, height, wall_band, 0.16)
    _add_band_box(bm_w, 0.0, -hy + thick * 0.5, cz, (hx - thick) * 2.0, thick, height, wall_band, 0.16)
    # Recessed terrazzo terrace roof deck inside parapet
    _add_band_box(bm_t, 0.0, 0.0, z_base + 0.14, (hx - thick) * 2.0 + 0.02, (hy - thick) * 2.0 + 0.02, 0.08, TRIM_TERRAZZO, 0.20)
    # Brass coping cap + hollow perimeter coral speed-band stripe
    _add_band_box(bm_t, hx - thick * 0.5, 0.0, cz_cap, thick + 0.09, hy * 2.0 + 0.09, 0.09, TRIM_BRASS, 0.28)
    _add_band_box(bm_t, -hx + thick * 0.5, 0.0, cz_cap, thick + 0.09, hy * 2.0 + 0.09, 0.09, TRIM_BRASS, 0.28)
    _add_band_box(bm_t, 0.0, hy - thick * 0.5, cz_cap, (hx - thick) * 2.0 + 0.09, thick + 0.09, 0.09, TRIM_BRASS, 0.28)
    _add_band_box(bm_t, 0.0, -hy + thick * 0.5, cz_cap, (hx - thick) * 2.0 + 0.09, thick + 0.09, 0.09, TRIM_BRASS, 0.28)
    _add_band_box(bm_t, hx + 0.015, 0.0, cb_z, 0.06, hy * 2.0 + 0.08, 0.11, TRIM_CORAL, 0.20)
    _add_band_box(bm_t, -hx - 0.015, 0.0, cb_z, 0.06, hy * 2.0 + 0.08, 0.11, TRIM_CORAL, 0.20)
    _add_band_box(bm_t, 0.0, hy + 0.015, cb_z, hx * 2.0 + 0.08, 0.06, 0.11, TRIM_CORAL, 0.20)
    _add_band_box(bm_t, 0.0, -hy - 0.015, cb_z, hx * 2.0 + 0.08, 0.06, 0.11, TRIM_CORAL, 0.20)


def _add_porthole(bm_t, bm_win, cx: float, cy: float, cz: float, radius: float, col_i: int, row_i: int) -> None:
    rot_y = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")
    xf_r = mathutils.Matrix.Translation((cx + 0.05, cy, cz)) @ rot_y
    res_o = bmesh.ops.create_cone(bm_t, cap_ends=True, cap_tris=False, segments=12, radius1=radius + 0.10, radius2=radius + 0.10, depth=0.14, matrix=xf_r)
    uv_t = _ensure_uv(bm_t)
    for f in {fc for v in res_o["verts"] for fc in v.link_faces}:
        for l in f.loops:
            l[uv_t].uv = (0.35 + (l.vert.co.y - cy) * 0.4, 0.37 + (l.vert.co.z - cz) * 0.2)
    xf_g = mathutils.Matrix.Translation((cx + 0.09, cy, cz)) @ rot_y
    res_g = bmesh.ops.create_cone(bm_win, cap_ends=True, cap_tris=False, segments=12, radius1=radius, radius2=radius, depth=0.08, matrix=xf_g)
    uv_w = _ensure_uv(bm_win)
    u0, u1 = (col_i % 8) / 8.0 + 0.01, (col_i % 8 + 1) / 8.0 - 0.01
    vt, vb = 1.0 - (row_i % 6) / 6.0 - 0.02, 1.0 - (row_i % 6 + 1) / 6.0 + 0.02
    for f in {fc for v in res_g["verts"] for fc in v.link_faces}:
        for l in f.loops:
            l[uv_w].uv = (u0 + (0.5 + (l.vert.co.y - cy) / (2.0 * radius)) * (u1 - u0), vb + (0.5 + (l.vert.co.z - cz) / (2.0 * radius)) * (vt - vb))


def _add_crown_band(bm_g, hx: float, hy: float, z: float, height: float, thick: float = 0.09, cx: float = 0.0) -> None:
    _add_band_box(bm_g, cx + hx, 0.0, z, thick, hy * 2.0 + thick, height, (0.10, 0.90), 0.30)
    _add_band_box(bm_g, cx - hx, 0.0, z, thick, hy * 2.0 + thick, height, (0.10, 0.90), 0.30)
    _add_band_box(bm_g, cx, hy, z, hx * 2.0 + thick, thick, height, (0.10, 0.90), 0.30)
    _add_band_box(bm_g, cx, -hy, z, hx * 2.0 + thick, thick, height, (0.10, 0.90), 0.30)


def _populate_podium(bm_w, bm_t, bm_win, bm_g) -> None:
    hx, hy, pod_h = 5.06, 6.52, Z_F3 - Z_PLINTH
    # Stepped terrazzo plinth base (exact ground contact Z=0.0, corner blocks to Y=+/-7.00)
    _add_band_box(bm_t, 0.0, 0.0, 0.225, 10.68, 13.72, Z_PLINTH, TRIM_TERRAZZO, 0.24)
    _add_band_box(bm_t, 5.26, 0.0, 0.11, 0.48, 5.40, 0.22, TRIM_TERRAZZO, 0.28)
    _add_band_box(bm_t, 5.06, 0.0, 0.28, 0.44, 4.90, 0.16, TRIM_TERRAZZO, 0.28)
    for sy in (-1.0, 1.0):
        _add_band_box(bm_t, 0.0, sy * 6.84, 0.26, 10.20, 0.32, 0.52, TRIM_TERRAZZO, 0.24)

    # 3-story podium core + proud central cream East bay & West rear stair core
    _add_band_box(bm_w, 0.0, 0.0, Z_PLINTH + pod_h * 0.5, hx * 2.0, hy * 2.0, pod_h, WALL_MINT, 0.14)
    _add_band_box(bm_w, 5.14, 0.0, Z_PLINTH + pod_h * 0.5, 0.42, 4.90, pod_h, WALL_CREAM, 0.15)
    _add_band_box(bm_w, -5.12, 0.0, Z_PLINTH + pod_h * 0.5, 0.36, 3.80, pod_h, WALL_CREAM, 0.15)

    for sy in (-1.0, 1.0):
        _add_band_box(bm_t, hx + 0.04, sy * (hy - 0.22), Z_PLINTH + (pod_h + 1.05) * 0.5, 0.46, 0.56, pod_h + 1.05, TRIM_MINT, 0.20)
        _add_band_box(bm_t, hx + 0.16, sy * (hy - 0.22), Z_PLINTH + (pod_h + 1.25) * 0.5, 0.22, 0.16, pod_h + 1.25, TRIM_BRASS, 0.35)
        _add_band_box(bm_t, -hx - 0.04, sy * (hy - 0.22), Z_PLINTH + (pod_h + 0.90) * 0.5, 0.42, 0.56, pod_h + 0.90, TRIM_MINT, 0.20)
        _add_band_box(bm_t, 5.34, sy * 2.52, Z_PLINTH + (pod_h + 1.15) * 0.5, 0.30, 0.44, pod_h + 1.15, TRIM_MINT, 0.20)
        _add_band_box(bm_t, 5.44, sy * 2.52, Z_PLINTH + (pod_h + 1.45) * 0.5, 0.12, 0.14, pod_h + 1.45, TRIM_BRASS, 0.35)
        _add_band_box(bm_t, 5.40, sy * 2.52, Z_F3 + 1.10, 0.22, 0.50, 0.16, TRIM_CORAL, 0.25)
        for ox in (-2.0, 2.0):
            _add_band_box(bm_t, ox, sy * (hy + 0.06), Z_PLINTH + pod_h * 0.5, 0.36, 0.22, pod_h, TRIM_MINT, 0.20)

    # Grand East Lobby Portal & sweeping Art Deco marquee canopy
    _add_band_box(bm_t, 5.26, 0.0, 2.05, 0.46, 3.90, 3.20, TRIM_BRASS, 0.32)
    _add_window_quad(bm_win, (5.46, 0.0, 1.98), 3.16, 2.86, "X", 1.0, 1, 4, 2.0, 1.0, 0.08)
    for sy in (-2.28, 2.28):
        _add_band_box(bm_t, 5.56, sy, 0.56, 0.46, 0.42, 0.72, TRIM_TERRAZZO, 0.28)
        _add_band_box(bm_t, 5.56, sy, 0.96, 0.50, 0.46, 0.08, TRIM_BRASS, 0.35)
    _add_band_box(bm_t, 5.34, 0.0, 3.66, 1.12, 5.24, 0.28, TRIM_MINT, 0.18)
    _add_band_box(bm_t, 5.36, 0.0, 3.74, 1.16, 5.36, 0.10, TRIM_CORAL, 0.24)
    _add_band_box(bm_t, 5.34, 0.0, 3.84, 1.04, 5.04, 0.08, TRIM_BRASS, 0.30)
    _add_band_box(bm_g, 5.91, 0.0, 3.59, 0.08, 5.08, 0.10, (0.10, 0.90), 0.30)

    _add_eyebrow_ring(bm_t, hx, hy, Z_F1, 0.38, 0.28, 0.22)
    _add_eyebrow_ring(bm_t, hx, hy, Z_F2, 0.38, 0.28, 0.22)
    _add_eyebrow_ring(bm_t, hx, hy, Z_F3, 0.40, 0.30, 0.24)
    _add_parapet(bm_w, bm_t, hx, hy, Z_F3, 0.80, WALL_CREAM)
    _add_crown_band(bm_g, hx + 0.14, hy + 0.14, Z_F3 + 0.72, 0.14, 0.10)

    for sy in (-4.70, 4.70):
        _add_window_with_frame(bm_t, bm_win, (hx, sy, 2.05), 2.15, 2.25, "X", 1.0, 2 if sy > 0 else 5, 4, 2.0)
    _add_window_with_frame(bm_t, bm_win, (-5.30, 0.0, 1.75), 1.65, 2.40, "X", -1.0, 0, 5, 1.0)
    for sy in (-4.35, 4.35):
        _add_window_with_frame(bm_t, bm_win, (-hx, sy, 2.15), 2.20, 1.80, "X", -1.0, 3 if sy > 0 else 6, 4, 1.0)

    for fi, zf in enumerate((Z_F1 + 1.75, Z_F2 + 1.75)):
        _add_window_with_frame(bm_t, bm_win, (5.35, 0.0, zf), 3.30, 1.85, "X", 1.0, fi * 2, 2 - fi, 2.0)
        for sy in (-4.82, 4.82):
            _add_window_with_frame(bm_t, bm_win, (hx, sy, zf), 2.05, 1.80, "X", 1.0, (fi + (3 if sy > 0 else 6)) % 8, fi + 1, 2.0)
        for sy in (-3.22, 3.22):
            _add_porthole(bm_t, bm_win, hx + 0.08, sy, zf + 0.08, 0.36, fi + 4, 2)
        _add_window_with_frame(bm_t, bm_win, (-5.30, 0.0, zf), 2.30, 1.65, "X", -1.0, fi + 1, fi + 2, 1.0)
        for sy in (-4.35, 4.35):
            _add_window_with_frame(bm_t, bm_win, (-hx, sy, zf), 2.20, 1.70, "X", -1.0, (fi + (5 if sy > 0 else 1)) % 8, fi, 1.0)

    for fi, zf in enumerate((2.15, Z_F1 + 1.75, Z_F2 + 1.75)):
        for sy in (-1.0, 1.0):
            for bi, bx in enumerate((-3.50, 0.0, 3.50)):
                _add_window_with_frame(bm_t, bm_win, (bx, sy * hy, zf), 1.95 if bi == 1 else 1.75, 1.72, "Y", sy, (bi * 2 + fi) % 8, fi, 1.0)


def _populate_setback_f4(bm_w, bm_t, bm_win) -> None:
    hx, hy, fh = 4.10, 5.20, Z_F4 - Z_F3
    _add_band_box(bm_w, 0.0, 0.0, Z_F3 + fh * 0.5, hx * 2.0, hy * 2.0, fh, WALL_MINT, 0.14)
    _add_band_box(bm_w, 4.22, 0.0, Z_F3 + fh * 0.5, 0.36, 4.10, fh, WALL_CREAM, 0.15)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            _add_band_box(bm_t, sx * hx, sy * hy, Z_F3 + (fh + 0.92) * 0.5, 0.44, 0.44, fh + 0.92, TRIM_MINT, 0.20)
            _add_band_box(bm_t, sx * (hx + 0.08), sy * (hy + 0.08), Z_F3 + (fh + 1.10) * 0.5, 0.16, 0.16, fh + 1.10, TRIM_BRASS, 0.35)
    for sy in (-1.0, 1.0):
        _add_band_box(bm_t, 4.38, sy * 2.08, Z_F3 + (fh + 0.95) * 0.5, 0.26, 0.36, fh + 0.95, TRIM_MINT, 0.20)
        _add_band_box(bm_t, 4.46, sy * 2.08, Z_F3 + (fh + 1.18) * 0.5, 0.10, 0.12, fh + 1.18, TRIM_BRASS, 0.35)

    _add_eyebrow_ring(bm_t, hx, hy, Z_F4, 0.34, 0.24, 0.22)
    _add_parapet(bm_w, bm_t, hx, hy, Z_F4, 0.72, WALL_CREAM)

    zf = Z_F3 + 1.75
    _add_window_with_frame(bm_t, bm_win, (4.40, 0.0, zf), 2.80, 1.76, "X", 1.0, 3, 2, 2.0)
    for sy in (-3.65, 3.65):
        _add_window_with_frame(bm_t, bm_win, (hx, sy, zf), 1.85, 1.68, "X", 1.0, 6 if sy > 0 else 1, 3, 1.0)
    for sy in (-2.75, 0.0, 2.75):
        _add_window_with_frame(bm_t, bm_win, (-hx, sy, zf), 1.85, 1.68, "X", -1.0, int(sy + 4) % 8, 2, 1.0)
    for sy in (-1.0, 1.0):
        for bi, bx in enumerate((-2.35, 0.0, 2.35)):
            _add_window_with_frame(bm_t, bm_win, (bx, sy * hy, zf), 1.65, 1.68, "Y", sy, (bi * 3 + 2) % 8, 1, 1.0)


def _populate_penthouse_and_crown(bm_w, bm_t, bm_win, bm_g) -> None:
    hx, hy, ph = 3.00, 3.70, Z_F5 - Z_F4
    _add_band_box(bm_w, 0.0, 0.0, Z_F4 + ph * 0.5, hx * 2.0, hy * 2.0, ph, WALL_CREAM, 0.15)
    _add_band_box(bm_w, 3.16, 0.0, Z_F4 + ph * 0.5, 0.36, 3.10, ph + 0.10, WALL_MINT, 0.15)
    for sy in (-1.0, 1.0):
        _add_band_box(bm_t, 3.34, sy * 1.56, Z_F4 + (ph + 0.85) * 0.5, 0.24, 0.34, ph + 0.85, TRIM_BRASS, 0.30)
        _add_band_box(bm_t, -hx, sy * (hy - 0.16), Z_F4 + (ph + 0.65) * 0.5, 0.36, 0.36, ph + 0.65, TRIM_MINT, 0.20)
        _add_band_box(bm_t, hx, sy * (hy - 0.16), Z_F4 + (ph + 0.65) * 0.5, 0.36, 0.36, ph + 0.65, TRIM_MINT, 0.20)

    _add_eyebrow_ring(bm_t, hx, hy, Z_F5, 0.34, 0.24, 0.24)
    _add_parapet(bm_w, bm_t, hx, hy, Z_F5, 0.52, WALL_MINT)
    _add_crown_band(bm_g, hx + 0.14, hy + 0.14, Z_F5 + 0.38, 0.14, 0.085)

    zf = Z_F4 + 1.65
    _add_window_with_frame(bm_t, bm_win, (3.34, 0.0, zf), 2.15, 1.65, "X", 1.0, 4, 1, 2.0)
    for sy in (-2.65, 2.65):
        _add_window_with_frame(bm_t, bm_win, (hx, sy, zf), 1.35, 1.55, "X", 1.0, 0 if sy > 0 else 5, 0, 1.0)
    _add_window_with_frame(bm_t, bm_win, (-hx, 0.0, zf), 2.20, 1.55, "X", -1.0, 2, 1, 2.0)
    for sy in (-1.0, 1.0):
        for bi, bx in enumerate((-1.55, 1.55)):
            _add_window_with_frame(bm_t, bm_win, (bx, sy * hy, zf), 1.55, 1.55, "Y", sy, (bi * 2 + 4) % 8, 3, 1.0)

    # Rooftop mechanical louver unit on rear terrace
    _add_band_box(bm_t, -3.45, -1.95, Z_F4 + 0.42, 0.90, 1.45, 0.84, TRIM_TERRAZZO, 0.25)
    _add_band_box(bm_t, -3.45, -1.95, Z_F4 + 0.88, 0.98, 1.52, 0.10, TRIM_BRASS, 0.30)

    # Stepped crown turret (cx=0.08) with proud cyan lantern band & brass mullions
    c1_hx, c1_hy, c1_h = 2.15, 2.35, Z_CROWN1 - Z_F5
    _add_band_box(bm_w, 0.08, 0.0, Z_F5 + c1_h * 0.5, c1_hx * 2.0, c1_hy * 2.0, c1_h, WALL_MINT, 0.16)
    _add_crown_band(bm_g, c1_hx + 0.09, c1_hy + 0.09, Z_F5 + c1_h * 0.56, 0.62, 0.12, cx=0.08)
    _add_band_box(bm_t, 0.08, 0.0, Z_CROWN1 - 0.04, c1_hx * 2.0 + 0.24, c1_hy * 2.0 + 0.24, 0.12, TRIM_TERRAZZO, 0.22)
    _add_band_box(bm_t, 0.08, 0.0, Z_CROWN1 - 0.12, c1_hx * 2.0 + 0.30, c1_hy * 2.0 + 0.30, 0.08, TRIM_CORAL, 0.22)
    for o in (-1.35, -0.45, 0.45, 1.35):
        _add_band_box(bm_t, 0.08 + c1_hx + 0.15, o, Z_F5 + c1_h * 0.56, 0.08, 0.09, 0.68, TRIM_BRASS, 0.35)
        _add_band_box(bm_t, 0.08 - c1_hx - 0.15, o, Z_F5 + c1_h * 0.56, 0.08, 0.09, 0.68, TRIM_BRASS, 0.35)
        _add_band_box(bm_t, 0.08 + o, c1_hy + 0.15, Z_F5 + c1_h * 0.56, 0.09, 0.08, 0.68, TRIM_BRASS, 0.35)
        _add_band_box(bm_t, 0.08 + o, -c1_hy - 0.15, Z_F5 + c1_h * 0.56, 0.09, 0.08, 0.68, TRIM_BRASS, 0.35)

    # Upper crown cap & vertical East bay neon fins
    c2_hx, c2_hy, c2_h = 1.25, 1.35, Z_CROWN2 - Z_CROWN1
    _add_band_box(bm_w, 0.08, 0.0, Z_CROWN1 + c2_h * 0.5, c2_hx * 2.0, c2_hy * 2.0, c2_h, WALL_CREAM, 0.18)
    _add_crown_band(bm_g, c2_hx + 0.09, c2_hy + 0.09, Z_CROWN1 + c2_h * 0.54, 0.34, 0.11, cx=0.08)
    _add_band_box(bm_t, 0.08, 0.0, Z_CROWN2 - 0.04, c2_hx * 2.0 + 0.22, c2_hy * 2.0 + 0.22, 0.12, TRIM_BRASS, 0.30)
    for sy in (-2.56, 2.56):
        _add_band_box(bm_g, 5.51, sy, (Z_F1 + Z_F3 + 0.85) * 0.5, 0.09, 0.11, Z_F3 + 0.85 - Z_F1, (0.10, 0.90), 0.25)

    # Brushed-brass fin spire reaching Z_APEX = 21.40m + cyan beacon collar
    spire_h = Z_APEX - Z_CROWN2
    xf_m = mathutils.Matrix.Translation((0.08, 0.0, Z_CROWN2 + spire_h * 0.5))
    res_m = bmesh.ops.create_cone(bm_t, cap_ends=True, cap_tris=False, segments=8, radius1=0.25, radius2=0.03, depth=spire_h, matrix=xf_m)
    uv_t = _ensure_uv(bm_t)
    for f in {fc for v in res_m["verts"] for fc in v.link_faces}:
        for l in f.loops:
            l[uv_t].uv = (0.4, 0.28 + ((l.vert.co.z - Z_CROWN2) / max(1e-4, spire_h)) * 0.18)
    for rot_deg in (0.0, 90.0):
        rr = math.radians(rot_deg)
        _add_band_box(bm_t, 0.08, 0.0, Z_CROWN2 + 0.50, 1.56, 0.12, 1.00, TRIM_BRASS, 0.35, rot_z=rr)
        _add_band_box(bm_t, 0.08, 0.0, Z_CROWN2 + 1.06, 1.04, 0.10, 0.62, TRIM_BRASS, 0.35, rot_z=rr)
    _add_crown_band(bm_g, 0.42, 0.42, Z_CROWN2 + 0.16, 0.20, 0.11, cx=0.08)


def _finalize_mesh(
    bm: bmesh.types.BMesh, name: str, mat: bpy.types.Material,
    bake_vcol: bool = True, bevel_w: float = 0.0, flat_normals: bool = False,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if flat_normals:
        for p in obj.data.polygons:
            p.use_smooth = False
        obj.data.update()
    else:
        apply_bevel_and_weighted_normals(obj, width=bevel_w, segments=1, angle_deg=42.0, weight=65)
    if bake_vcol:
        bake_ao_cavity_height_vcol(obj, samples=12, attr_name="Col", distance=1.8)
        soften_vcol(obj, ao_floor=0.88, ao_blend=0.16, curv_blend=0.18, height_floor=0.58)
    return obj


def _export_tower_lod1(out_path: str, src_objs: list[bpy.types.Object]) -> None:
    """Export deco_tower_lod1.glb decimating only walls/trim so windows & crown glow stay artifact-free."""
    lod1_path = f"{os.path.splitext(out_path)[0]}_lod1.glb"
    dups, dup_meshes = [], []
    preserve = {"tower_windows", "tower_crown_glow"}
    try:
        for obj in src_objs:
            dup = obj.copy()
            dup_me = obj.data.copy()
            dup.data = dup_me
            bpy.context.scene.collection.objects.link(dup)
            dups.append(dup)
            dup_meshes.append(dup_me)
            if obj.name not in preserve and tri_count(dup) > 120:
                bpy.ops.object.select_all(action="DESELECT")
                dup.select_set(True)
                bpy.context.view_layer.objects.active = dup
                mod = dup.modifiers.new(name="Lod1Decimate", type="DECIMATE")
                mod.decimate_type = "COLLAPSE"
                mod.ratio = 0.35
                mod.use_collapse_triangulate = True
                mod.delimit = {"UV", "SHARP"}
                bpy.ops.object.modifier_apply(modifier=mod.name)
            if obj.name == "tower_windows":
                for p in dup_me.polygons:
                    p.use_smooth = False
                dup_me.update()
        # Swap names cleanly so glTF preserves exact base mesh names without .001 suffix
        orig_names = [(o, o.name, o.data.name) for o in src_objs]
        for o in src_objs:
            o.name = f"_hi_{o.name}"
            o.data.name = f"_hi_{o.data.name}"
        for dup, (_o, oname, mname) in zip(dups, orig_names):
            dup.name = oname
            dup.data.name = mname
        bpy.ops.object.select_all(action="DESELECT")
        for dup in dups:
            dup.select_set(True)
        bpy.context.view_layer.objects.active = dups[0]
        bpy.ops.export_scene.gltf(
            filepath=lod1_path, use_selection=True, export_format="GLB", export_yup=True,
            export_apply=True, export_texcoords=True, export_normals=True,
            export_vertex_color="ACTIVE", export_materials="EXPORT", export_image_format="AUTO",
        )
        print(f"EXPORTED LOD1 {os.path.basename(lod1_path)} | {os.path.getsize(lod1_path):,} bytes | {sum(tri_count(d) for d in dups):,} tris")
    finally:
        for dup in dups:
            bpy.data.objects.remove(dup, do_unlink=True)
        for me in dup_meshes:
            if me.users == 0:
                bpy.data.meshes.remove(me, do_unlink=True)


def build_deco_tower(out_dir: str) -> None:
    """Build and export deco_tower.glb + deco_tower_lod1.glb to out_dir."""
    clear_scene()
    bm_w, bm_t, bm_win, bm_g = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    _populate_podium(bm_w, bm_t, bm_win, bm_g)
    _populate_setback_f4(bm_w, bm_t, bm_win)
    _populate_penthouse_and_crown(bm_w, bm_t, bm_win, bm_g)

    objs = [
        _finalize_mesh(bm_w, "tower_walls", build_tower_walls_mat(), bake_vcol=True, bevel_w=0.015),
        _finalize_mesh(bm_t, "tower_trim", build_tower_trim_mat(), bake_vcol=True, bevel_w=0.0),
        _finalize_mesh(bm_win, "tower_windows", build_tower_windows_mat(), bake_vcol=False, flat_normals=True),
        _finalize_mesh(bm_g, "tower_crown_glow", build_tower_crown_glow_mat(), bake_vcol=False, flat_normals=True),
    ]
    reground_z0(objs)
    drop_unused_images()

    out_path = os.path.join(out_dir, "deco_tower.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    _export_tower_lod1(out_path, objs)

    bmin, bmax = world_bounds(objs)
    per_mesh = ", ".join(f"{o.name}={tri_count(o)}" for o in objs)
    print(f"DECO_TOWER SUMMARY | tris={sum(tri_count(o) for o in objs)} ({per_mesh}) | X={bmax[0] - bmin[0]:.3f} Y={bmax[1] - bmin[1]:.3f} Z={bmax[2] - bmin[2]:.3f} minZ={bmin[2]:.4f}")


if __name__ == "__main__":
    target_dir = sys.argv[sys.argv.index("--out-dir") + 1] if "--out-dir" in sys.argv else "web/public/assets"
    build_deco_tower(target_dir)
