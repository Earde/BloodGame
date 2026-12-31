"""Blender 5.3 builder for the Vice Coast Police interceptor sedan (vcpd_cruiser.glb)."""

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
import mathutils

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.arm_materials import soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, reground_z0, tri_count, world_bounds,
)
from slices.traffic.vcpd_livery import (
    BODY_UV, DETAIL_UV, build_vcpd_body_material,
    build_vcpd_details_material, build_vcpd_static_materials,
)

MAX_TRIS_LOD0 = 9800
MAX_TRIS_LOD1 = 1900

HALF_W = 0.96
AXLE_Y_FRONT = 1.42
AXLE_Y_REAR = -1.42
WHEEL_X = 0.82
TIRE_R = 0.345
ROOF_Z = 1.43
ROCKER_Z = 0.22


def _set_face_rect_uv(face: bmesh.types.BMFace, uv_layer, rect: tuple[float, float, float, float], axis: str, x_inv: bool = False) -> None:
    """Assign normalized rectangular UVs onto a face along the chosen projection plane."""
    u0, v0, u1, v1 = rect
    cos = [l.vert.co for l in face.loops]
    us = [c.y if axis == "yz" else c.x for c in cos]
    vs = [c.y if axis == "xy" else c.z for c in cos]
    umin, umax = min(us), max(us)
    vmin, vmax = min(vs), max(vs)
    uspan, vspan = max(1e-5, umax - umin), max(1e-5, vmax - vmin)
    for loop, pu, pv in zip(face.loops, us, vs):
        fu = (pu - umin) / uspan
        loop[uv_layer].uv = (u0 + ((1.0 - fu) if x_inv else fu) * (u1 - u0), v0 + ((pv - vmin) / vspan) * (v1 - v0))


def _add_uv_box(
    bm: bmesh.types.BMesh, uv_layer, center: tuple[float, float, float], size: tuple[float, float, float],
    rect: tuple[float, float, float, float], *, bevel: float = 0.012, segs: int = 1,
    rot: mathutils.Matrix | None = None, smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Create a beveled box safely in Blender 5.3 (filters invalid BMVerts after bevel)."""
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((*size, 1.0)))
    vset = {v for v in res["verts"] if v.is_valid}
    edges = [e for e in {e for v in vset for e in v.link_edges} if e.is_valid and all(v in vset for v in e.verts)]
    if bevel > 0.0 and edges:
        bev = bmesh.ops.bevel(bm, geom=edges, offset=min(bevel, min(size) * 0.45),
                              segments=max(1, segs), profile=0.5, affect="EDGES", clamp_overlap=True)
        vset = {v for v in vset | set(bev.get("verts", ())) if v.is_valid}
    faces = [f for f in {f for v in vset for f in v.link_faces} if f.is_valid and all(v in vset for v in f.verts)]
    u0, v0, u1, v1 = rect
    uc, vc = (u0 + u1) * 0.5, (v0 + v1) * 0.5
    us, vs = (u1 - u0) * 0.85, (v1 - v0) * 0.85
    for f in faces:
        f.smooth = smooth
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            a, b = (co.y, co.z) if ax >= ay and ax >= az else ((co.x, co.z) if ay >= az else (co.x, co.y))
            loop[uv_layer].uv = (uc + math.sin(a * 0.65) * 0.5 * us, vc + math.sin(b * 0.65) * 0.5 * vs)
    return faces


def _add_decal_quad(
    bm: bmesh.types.BMesh, uv_layer, verts_co: list[tuple[float, float, float]],
    rect: tuple[float, float, float, float], axis: str, x_inv: bool = False,
) -> bmesh.types.BMFace:
    f = bm.faces.new([bm.verts.new(p) for p in verts_co])
    f.smooth = True
    _set_face_rect_uv(f, uv_layer, rect, axis, x_inv=x_inv)
    return f


def _add_cylinder(
    bm: bmesh.types.BMesh, uv_layer, center: tuple[float, float, float], radius: float, depth: float,
    segs: int, rect: tuple[float, float, float, float], *, rot: mathutils.Matrix | None = None,
    cap: bool = True, smooth: bool = True,
) -> None:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    res = bmesh.ops.create_cone(
        bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth, matrix=xf
    )
    vset = set(res["verts"])
    u0, v0, u1, v1 = rect
    for f in {f for v in vset for f in v.link_faces}:
        if all(v in vset for v in f.verts):
            f.smooth = smooth
            for loop in f.loops:
                loop[uv_layer].uv = (
                    u0 + ((loop.vert.co.y * 0.5 + 0.5) % 1.0) * (u1 - u0),
                    v0 + ((loop.vert.co.z * 0.5 + 0.5) % 1.0) * (v1 - v0),
                )


def _add_wheel_arch_flare(
    bm: bmesh.types.BMesh, uv_layer, ay: float, sx: float, r_in: float, r_out: float,
    width_x: float, rect: tuple[float, float, float, float], segs: int = 16,
) -> None:
    """Extrude a smooth tangent-aligned curved wheel-arch lip (zero radial teeth!)."""
    uc, vc = (rect[0] + rect[2]) * 0.5, (rect[1] + rect[3]) * 0.5
    xi, xo = sx * (HALF_W - 0.015), sx * (HALF_W + width_x)
    rings = []
    for i in range(segs + 1):
        ca, sa = math.cos(math.pi * i / segs), math.sin(math.pi * i / segs)
        zi, zo = max(ROCKER_Z, TIRE_R + sa * r_in), max(ROCKER_Z, TIRE_R + sa * r_out)
        yi, yo = ay + ca * r_in, ay + ca * r_out
        rings.append([bm.verts.new(p) for p in ((xi, yi, zi), (xo, yi, zi), (xo, yo, zo), (xi, yo, zo))])
    for i in range(segs):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(4):
            nk = (k + 1) % 4
            f = bm.faces.new([r0[k], r0[nk], r1[nk], r1[k]] if sx > 0 else [r0[nk], r0[k], r1[k], r1[nk]])
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (uc, vc)


def _add_pillar_prism(bm: bmesh.types.BMesh, uv_layer, bot_pts, top_pts, rect) -> None:
    """Loft a flush-tucked pillar directly from beltline to roof rail."""
    uc, vc = (rect[0] + rect[2]) * 0.5, (rect[1] + rect[3]) * 0.5
    bv, tv = [bm.verts.new(p) for p in bot_pts], [bm.verts.new(p) for p in top_pts]
    quads = ([bv[i], bv[(i + 1) % 4], tv[(i + 1) % 4], tv[i]] for i in range(4))
    for q in (*quads, [bv[3], bv[2], bv[1], bv[0]], tv):
        f = bm.faces.new(q)
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (uc, vc)


def _add_revolved_ring(bm: bmesh.types.BMesh, uv_layer, cx: float, cy: float, cz: float, sx: float, profile_rx, segs: int, rect) -> None:
    """Revolve a 2D (radius, local_x_offset) profile around the axle X axis."""
    u0, v0, u1, v1 = rect
    rings = [[bm.verts.new((cx + sx * dx, cy + math.cos(math.tau * i / segs) * r, cz + math.sin(math.tau * i / segs) * r)) for r, dx in profile_rx] for i in range(segs)]
    n_p = len(profile_rx)
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for k in range(n_p - 1):
            q = [r0[k], r0[k + 1], r1[k + 1], r1[k]]
            f = bm.faces.new(q if sx > 0 else list(reversed(q)))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (u0 + (i / segs) * (u1 - u0), v0 + (k / max(1, n_p - 1)) * (v1 - v0))


def _build_body(mat: bpy.types.Material) -> bpy.types.Object:
    """Build muscular 1980s B&W police sedan body with wheel arches and crisp SDF livery."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    b_uv, w_uv, s_uv = BODY_UV["black"], BODY_UV["white"], BODY_UV["stripe_band"]

    # Lower tub bays segmented cleanly around wheel arches so tires sit inside recessed wells.
    tubs = (
        ((0.0, -2.075, 0.56), (HALF_W * 2.0, 0.50, 0.64), b_uv, 0.035, 2),   # rear overhang
        ((0.0, -1.42, 0.80), (HALF_W * 2.0, 0.88, 0.22), b_uv, 0.032, 2),    # over rear arch
        ((0.0, -1.42, 0.52), (1.18, 0.88, 0.48), b_uv, 0.015, 1),            # rear inner bulkhead
        ((0.0, -0.95, 0.56), (HALF_W * 2.0, 0.16, 0.66), b_uv, 0.025, 2),    # rear quarter bridge
        ((0.0, -0.01, 0.56), (HALF_W * 2.0, 1.74, 0.66), w_uv, 0.026, 2),    # white door tub
        ((0.0, -0.01, 0.25), (HALF_W * 2.0 + 0.01, 1.78, 0.09), b_uv, 0.012, 1),  # black rocker
        ((0.0, 0.94, 0.56), (HALF_W * 2.0, 0.16, 0.66), b_uv, 0.025, 2),     # front bridge
        ((0.0, 1.42, 0.80), (HALF_W * 2.0, 0.88, 0.22), b_uv, 0.032, 2),     # over front arch
        ((0.0, 1.42, 0.52), (1.18, 0.88, 0.48), b_uv, 0.015, 1),             # front engine core
        ((0.0, 2.055, 0.57), (HALF_W * 2.0, 0.46, 0.64), b_uv, 0.032, 2),    # front nose header
        ((0.0, 1.50, 0.915), (1.16, 1.38, 0.045), b_uv, 0.022, 2),           # hood cowl
        ((0.0, 1.46, 0.94), (0.58, 1.32, 0.025), b_uv, 0.012, 1),            # hood power bulge
        ((0.0, -1.78, 0.912), (1.52, 0.98, 0.035), b_uv, 0.018, 2),          # trunk deck
        ((0.0, -2.28, 0.925), (1.88, 0.11, 0.045), b_uv, 0.014, 1),          # trunk lip
        ((0.0, -0.14, ROOF_Z - 0.035), (1.56, 1.62, 0.075), w_uv, 0.032, 2), # white roof cap
    )
    for ctr, sz, rect, bev, segs in tubs:
        _add_uv_box(bm, uv, ctr, sz, rect, bevel=bev, segs=segs)

    # Smooth curved wheel arch eyebrow flares (replaces spiky rotated boxes!).
    for ay in (AXLE_Y_FRONT, AXLE_Y_REAR):
        for sx in (-1.0, 1.0):
            _add_wheel_arch_flare(bm, uv, ay, sx, 0.375, 0.425, 0.028, b_uv, segs=16)

    # Flush-tucked A, B, and C pillars lofted cleanly from beltline to roof rail + side mirrors.
    for sx in (-1.0, 1.0):
        xo, xi, xro, xri = sx * 0.79, sx * 0.715, sx * 0.755, sx * 0.685
        for yb0, yb1, yt0, yt1, p_uv in (
            (0.90, 0.78, 0.62, 0.51, w_uv),    # A-pillar (white)
            (-0.01, -0.11, -0.01, -0.11, w_uv),  # B-pillar (white)
            (-0.89, -1.20, -0.74, -0.92, b_uv),  # C-pillar (classic black sail)
        ):
            _add_pillar_prism(bm, uv, [(xo, yb0, 0.87), (xo, yb1, 0.87), (xi, yb1, 0.87), (xi, yb0, 0.87)],
                              [(xro, yt0, 1.40), (xro, yt1, 1.40), (xri, yt1, 1.40), (xri, yt0, 1.40)], p_uv)
        _add_uv_box(bm, uv, (sx * (HALF_W + 0.008), -0.01, 0.84), (0.022, 1.72, 0.028), b_uv, bevel=0.005)
        _add_uv_box(bm, uv, (sx * 1.005, 0.58, 0.94), (0.125, 0.092, 0.082), b_uv, bevel=0.014)
        _add_uv_box(bm, uv, (sx * 0.945, 0.58, 0.92), (0.08, 0.036, 0.032), b_uv, bevel=0.006)

    # Crisp NON-MIRRORED decal quads (0.008 m proud of tub -> zero z-fighting!).
    # Right (+X): screen-right is +Y (rear->front). Left (-X): screen-right is -Y (front->rear).
    xd = HALF_W + 0.008
    for sx, x_inv in ((1.0, False), (-1.0, True)):
        x = sx * xd
        y0, y1 = (-0.82, 0.80) if not x_inv else (0.80, -0.82)
        _add_decal_quad(bm, uv, [(x, y0, 0.305), (x, y1, 0.305), (x, y1, 0.825), (x, y0, 0.825)], BODY_UV["door_panel"], "yz", x_inv=x_inv)
        # Front fender "06" cleanly centered behind/above front arch (zero overlap!).
        fy0, fy1 = (0.89, 1.25) if not x_inv else (1.25, 0.89)
        _add_decal_quad(bm, uv, [(x, fy0, 0.675), (x, fy1, 0.675), (x, fy1, 0.855), (x, fy0, 0.855)], BODY_UV["fender_06"], "yz", x_inv=x_inv)
        # Matching teal/gold continuation stripes aligned 1:1 with door panel z=[0.305, 0.825].
        ry0, ry1 = (-2.28, -1.86) if not x_inv else (-1.86, -2.28)
        _add_decal_quad(bm, uv, [(x, ry0, 0.305), (x, ry1, 0.305), (x, ry1, 0.825), (x, ry0, 0.825)], s_uv, "yz", x_inv=x_inv)
        ny0, ny1 = (1.84, 2.24) if not x_inv else (2.24, 1.84)
        _add_decal_quad(bm, uv, [(x, ny0, 0.305), (x, ny1, 0.305), (x, ny1, 0.825), (x, ny0, 0.825)], s_uv, "yz", x_inv=x_inv)

    # Roof "06" decal quad behind lightbar (upright from rear chase camera).
    rz = ROOF_Z + 0.006
    _add_decal_quad(bm, uv, [(-0.48, -0.78, rz), (0.48, -0.78, rz), (0.48, -0.26, rz), (-0.48, -0.26, rz)], BODY_UV["roof_06"], "xy")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("vcpd_body")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("vcpd_body", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=65)
    bake_ao_cavity_height_vcol(obj, samples=12, attr_name="Col", distance=0.85)
    soften_vcol(obj, ao_floor=0.78, ao_blend=0.35, curv_blend=0.28, height_floor=0.50)
    return obj


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    """Build flat-shaded recessed glazing panes (use_smooth=False eliminates reflection swirls!)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    def _pane(pts: list[tuple[float, float, float]]) -> None:
        f = bm.faces.new([bm.verts.new(p) for p in pts])
        f.smooth = False
        _set_face_rect_uv(f, uv, (0.05, 0.05, 0.95, 0.95), "xy")

    _pane([(-0.74, 0.92, 0.89), (0.74, 0.92, 0.89), (0.72, 0.59, 1.39), (-0.72, 0.59, 1.39)])   # windshield
    _pane([(0.73, -1.16, 0.89), (-0.73, -1.16, 0.89), (-0.71, -0.84, 1.39), (0.71, -0.84, 1.39)])  # rear
    for sx in (-1.0, 1.0):
        xl, xh = sx * 0.775, sx * 0.735
        if sx > 0:
            _pane([(xl, -0.02, 0.89), (xl, 0.74, 0.89), (xh, 0.55, 1.37), (xh, -0.02, 1.37)])
            _pane([(xl, -0.90, 0.89), (xl, -0.10, 0.89), (xh, -0.10, 1.37), (xh, -0.78, 1.37)])
        else:
            _pane([(xl, 0.74, 0.89), (xl, -0.02, 0.89), (xh, -0.02, 1.37), (xh, 0.55, 1.37)])
            _pane([(xl, -0.10, 0.89), (xl, -0.90, 0.89), (xh, -0.78, 1.37), (xh, -0.10, 1.37)])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("vcpd_glass")
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    obj = bpy.data.objects.new("vcpd_glass", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def _add_wheel(bm: bmesh.types.BMesh, uv, cx: float, cy: float, sx: float) -> None:
    """Revolved 3D tire + deep-dish black steel interceptor wheel + domed chrome dog-dish cap."""
    rot_w = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")
    tire_prof = [(0.205, -0.105), (0.310, -0.118), (0.345, -0.095), (0.345, 0.095), (0.310, 0.122), (0.215, 0.112), (0.205, 0.088)]
    rim_prof = [(0.215, 0.106), (0.208, 0.055), (0.165, 0.042), (0.115, 0.068), (0.102, 0.082)]
    cap_prof = [(0.112, 0.072), (0.112, 0.108), (0.088, 0.128), (0.042, 0.138), (0.008, 0.140)]
    _add_revolved_ring(bm, uv, cx, cy, TIRE_R, sx, tire_prof, 24, DETAIL_UV["tire"])
    _add_revolved_ring(bm, uv, cx, cy, TIRE_R, sx, rim_prof, 20, DETAIL_UV["steel_dark"])
    _add_revolved_ring(bm, uv, cx, cy, TIRE_R, sx, cap_prof, 18, DETAIL_UV["chrome"])
    for k in range(5):
        ang = k * (math.tau / 5.0)
        _add_cylinder(bm, uv, (cx + sx * 0.078, cy + math.cos(ang) * 0.142, TIRE_R + math.sin(ang) * 0.142), 0.013, 0.022, 6, DETAIL_UV["chrome"], rot=rot_w)
    _add_cylinder(bm, uv, (cx - sx * 0.06, cy, TIRE_R), 0.28, 0.04, 14, DETAIL_UV["tire"], rot=rot_w)


def _build_details(mat: bpy.types.Material) -> bpy.types.Object:
    """Build wheels, push bullbar, bumpers, grille, spotlights, lightbar rack, lights, and cabin."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    d = DETAIL_UV

    for ay in (AXLE_Y_FRONT, AXLE_Y_REAR):
        for sx in (-1.0, 1.0):
            _add_wheel(bm, uv, sx * WHEEL_X, ay, sx)

    # Chrome bumpers + rubber rub-strips + muscular front steel push bullbar.
    hardware = (
        ((0.0, 2.34, 0.36), (2.00, 0.18, 0.19), d["chrome"], 0.024, 2),
        ((0.0, 2.425, 0.36), (1.96, 0.035, 0.065), d["tire"], 0.008, 1),
        ((0.0, -2.35, 0.37), (2.00, 0.19, 0.19), d["chrome"], 0.024, 2),
        ((0.0, -2.44, 0.37), (1.96, 0.035, 0.065), d["tire"], 0.008, 1),
        ((0.0, 2.46, 0.72), (0.76, 0.055, 0.055), d["steel_dark"], 0.010, 1),
        ((0.0, 2.46, 0.51), (0.76, 0.055, 0.055), d["steel_dark"], 0.010, 1),
        ((0.0, 2.295, 0.81), (0.94, 0.03, 0.03), d["chrome"], 0.006, 1),
        ((0.0, 2.295, 0.51), (0.94, 0.03, 0.03), d["chrome"], 0.006, 1),
        ((0.0, 2.22, 0.91), (0.035, 0.05, 0.055), d["chrome"], 0.008, 1),
        ((0.0, 0.04, ROOF_Z + 0.068), (1.28, 0.26, 0.042), d["steel_dark"], 0.008, 1),
        ((0.0, 0.04, ROOF_Z + 0.135), (0.24, 0.27, 0.105), d["chrome"], 0.014, 1),
        ((0.0, 0.178, ROOF_Z + 0.135), (0.18, 0.015, 0.065), d["takedown"], 0.004, 1),
        ((0.0, 0.62, 0.78), (1.42, 0.34, 0.22), d["interior"], 0.02, 1),
        ((0.0, 0.02, 0.74), (1.36, 0.18, 0.44), d["interior"], 0.02, 1),
        ((0.0, -0.78, 0.76), (1.36, 0.18, 0.46), d["interior"], 0.02, 1),
        ((0.0, 0.04, 0.35), (1.68, 3.60, 0.12), d["tire"], 0.01, 1),
    )
    for ctr, sz, rect, bev, segs in hardware:
        _add_uv_box(bm, uv, ctr, sz, rect, bevel=bev, segs=segs)

    # Recessed egg-crate front grille & front/rear non-mirrored "VCPD" license plates.
    _add_decal_quad(bm, uv, [(0.44, 2.292, 0.52), (-0.44, 2.292, 0.52), (-0.44, 2.292, 0.80), (0.44, 2.292, 0.80)], d["grille"], "xz", x_inv=True)
    _add_decal_quad(bm, uv, [(0.18, 2.448, 0.30), (-0.18, 2.448, 0.30), (-0.18, 2.448, 0.43), (0.18, 2.448, 0.43)], d["plate"], "xz", x_inv=True)
    _add_decal_quad(bm, uv, [(-0.18, -2.342, 0.61), (0.18, -2.342, 0.61), (0.18, -2.342, 0.75), (-0.18, -2.342, 0.75)], d["plate"], "xz", x_inv=False)

    rot_x = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    for sx in (-1.0, 1.0):
        px = sx * 0.36
        _add_uv_box(bm, uv, (px, 2.46, 0.56), (0.068, 0.11, 0.60), d["steel_dark"], bevel=0.012)
        _add_uv_box(bm, uv, (px, 2.515, 0.56), (0.062, 0.035, 0.52), d["tire"], bevel=0.006)
        _add_uv_box(bm, uv, (px, 2.36, 0.34), (0.072, 0.18, 0.09), d["steel_dark"], bevel=0.008)
        _add_uv_box(bm, uv, (sx * 0.54, 0.04, ROOF_Z + 0.032), (0.09, 0.24, 0.065), d["steel_dark"], bevel=0.008)
        _add_uv_box(bm, uv, (sx * 0.38, 0.02, 1.03), (0.24, 0.10, 0.16), d["interior"], bevel=0.02)
        # Headlights, amber markers, taillights, exhaust tips, door handles.
        _add_uv_box(bm, uv, (sx * 0.67, 2.288, 0.69), (0.38, 0.032, 0.19), d["chrome"], bevel=0.006)
        for hx in (sx * 0.58, sx * 0.74):
            _add_uv_box(bm, uv, (hx, 2.298, 0.69), (0.145, 0.025, 0.135), d["headlight"], bevel=0.005)
        _add_uv_box(bm, uv, (sx * 0.90, 2.285, 0.69), (0.11, 0.055, 0.155), d["amber"], bevel=0.008)
        _add_uv_box(bm, uv, (sx * 0.65, 2.435, 0.36), (0.16, 0.025, 0.052), d["amber"], bevel=0.005)
        _add_uv_box(bm, uv, (sx * 0.64, -2.326, 0.68), (0.52, 0.035, 0.165), d["chrome"], bevel=0.006)
        _add_uv_box(bm, uv, (sx * 0.64, -2.340, 0.68), (0.47, 0.022, 0.125), d["taillight"], bevel=0.005)
        _add_cylinder(bm, uv, (sx * 0.52, -2.41, 0.22), 0.032, 0.14, 8, d["chrome"], rot=rot_x)
        for hy in (0.12, -0.62):
            _add_uv_box(bm, uv, (sx * (HALF_W + 0.016), hy, 0.77), (0.022, 0.13, 0.028), d["chrome"], bevel=0.005)
        # Dual A-pillar police spotlights.
        _add_cylinder(bm, uv, (sx * 0.90, 0.74, 1.04), 0.072, 0.095, 12, d["chrome"], rot=rot_x)
        _add_cylinder(bm, uv, (sx * 0.90, 0.792, 1.04), 0.060, 0.016, 12, d["takedown"], rot=rot_x)
        _add_uv_box(bm, uv, (sx * 0.83, 0.72, 1.04), (0.12, 0.032, 0.032), d["steel_dark"], bevel=0.005)

    # Rear whip radio antenna on left rear quarter.
    _add_cylinder(bm, uv, (-0.84, -1.78, 1.24), 0.006, 0.68, 6, d["chrome"])
    _add_cylinder(bm, uv, (-0.84, -1.78, 0.90), 0.022, 0.04, 8, d["steel_dark"])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("vcpd_details")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("vcpd_details", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=62)
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.75)
    soften_vcol(obj, ao_floor=0.76, ao_blend=0.35, curv_blend=0.25, height_floor=0.48)
    return obj


def _build_strobe_lens(name: str, x_center: float, mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    _add_uv_box(bm, uv, (x_center, 0.04, ROOF_Z + 0.135), (0.50, 0.26, 0.112), (0.1, 0.1, 0.9, 0.9), bevel=0.024, segs=2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=60)
    return obj


def _strip_lod1_dup_suffixes(glb_path: str) -> None:
    with open(glb_path, "rb") as fp:
        data = fp.read()
    magic, version, _total = struct.unpack_from("<III", data, 0)
    json_len, json_type = struct.unpack_from("<II", data, 12)
    doc = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    for key in ("meshes", "nodes"):
        for item in doc.get(key, ()):
            if isinstance(item.get("name"), str):
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    raw = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((4 - (len(raw) % 4)) % 4)
    tail = data[20 + json_len :]
    with open(glb_path, "wb") as fp:
        fp.write(struct.pack("<III", magic, version, 20 + len(raw) + len(tail)) + struct.pack("<II", len(raw), json_type) + raw + tail)


def _export_vcpd_lod1(out_path: str, objs: dict[str, bpy.types.Object]) -> None:
    lod1_path = f"{os.path.splitext(out_path)[0]}_lod1.glb"
    ratios = {"vcpd_body": 0.25, "vcpd_glass": 1.0, "vcpd_details": 0.19, "vcpd_strobe_red": 0.30, "vcpd_strobe_blue": 0.30}
    dups: list[bpy.types.Object] = []
    dup_meshes: list[bpy.types.Mesh] = []
    try:
        for name, src in objs.items():
            dup, dme = src.copy(), src.data.copy()
            dup.data = dme
            bpy.context.scene.collection.objects.link(dup)
            dups.append(dup)
            dup_meshes.append(dme)
            r = ratios.get(name, 0.3)
            if r < 0.99 and tri_count(dup) > 40:
                bpy.ops.object.select_all(action="DESELECT")
                dup.select_set(True)
                bpy.context.view_layer.objects.active = dup
                mod = dup.modifiers.new(name="Lod1Dec", type="DECIMATE")
                mod.decimate_type, mod.ratio, mod.use_collapse_triangulate, mod.delimit = "COLLAPSE", r, True, {"UV"}
                bpy.ops.object.modifier_apply(modifier=mod.name)
                dme.validate(verbose=False)
                dme.update()
        bpy.ops.object.select_all(action="DESELECT")
        for d in dups:
            d.select_set(True)
        bpy.context.view_layer.objects.active = dups[0]
        bpy.ops.export_scene.gltf(
            filepath=lod1_path, use_selection=True, export_format="GLB", export_yup=True,
            export_apply=True, export_texcoords=True, export_normals=True,
            export_vertex_color="ACTIVE", export_materials="EXPORT", export_image_format="AUTO",
        )
        _strip_lod1_dup_suffixes(lod1_path)
        total_t = sum(tri_count(d) for d in dups)
        print(f"EXPORTED LOD1 {os.path.basename(lod1_path)} | {os.path.getsize(lod1_path):,} bytes | {total_t:,} tris")
        assert total_t <= MAX_TRIS_LOD1, f"LOD1 tris {total_t} > {MAX_TRIS_LOD1}"
    finally:
        for d in dups:
            bpy.data.objects.remove(d, do_unlink=True)
        for m in dup_meshes:
            if m.users == 0:
                bpy.data.meshes.remove(m, do_unlink=True)


def build_vcpd_cruiser(out_dir: str) -> None:
    print("\n--- Building vcpd_cruiser.glb (VCPD 06 Police Interceptor) ---")
    clear_scene()
    body_mat = build_vcpd_body_material()
    details_mat = build_vcpd_details_material()
    static_mats = build_vcpd_static_materials()
    objs = {
        "vcpd_body": _build_body(body_mat),
        "vcpd_glass": _build_glass(static_mats["vcpd_glass"]),
        "vcpd_details": _build_details(details_mat),
        "vcpd_strobe_red": _build_strobe_lens("vcpd_strobe_red", -0.37, static_mats["vcpd_strobe_red"]),
        "vcpd_strobe_blue": _build_strobe_lens("vcpd_strobe_blue", 0.37, static_mats["vcpd_strobe_blue"]),
    }
    drop_unused_images()
    reground_z0(list(objs.values()))
    total_tris = sum(tri_count(o) for o in objs.values())
    bmin, bmax = world_bounds(list(objs.values()))
    print(f"  vcpd_cruiser totals: {total_tris:,} tris | bounds={[round(bmax[i] - bmin[i], 3) for i in range(3)]} minZ={bmin[2]:.4f}")
    for n, o in objs.items():
        print(f"    {n}: {tri_count(o):,} tris")
    assert total_tris <= MAX_TRIS_LOD0, f"LOD0 tris {total_tris} > {MAX_TRIS_LOD0}"
    out_path = os.path.join(out_dir, "vcpd_cruiser.glb")
    export_glb(out_path, export_vertex_color="ACTIVE")
    _export_vcpd_lod1(out_path, objs)


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build vcpd_cruiser.glb and vcpd_cruiser_lod1.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_vcpd_cruiser(parser.parse_args(argv).out_dir)


if __name__ == "__main__":
    main()
