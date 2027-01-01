"""Blender 5.3 builder for the 2-story enterable Coastal Commercial Storefront (coastal_shop.glb).

Front facade faces Blender +X (glTF +X / East). Exports 6 meshes (5 base PBR textures, 0 extra VRAM for jukebox):
- shop_walls (sunlit cream stucco, tiled speckled terrazzo floor, walnut bar, stepped cornice, outdoor cafe)
- shop_trim (rounded scalloped awnings w/ end-caps, brass mullions/register/pendants, louvered HVAC, espresso)
- shop_glass (translucent reflective ground-floor storefront glass revealing walk-in interior)
- shop_sign (horizontal matte-backed 'PALM SURF & ESPRESSO' dual-tone neon marquee)
- shop_interior_glow (warm amber 2nd-story/rear windows, sconces, pendant bulbs, chalkboard & 3 surf posters)
- shop_jukebox_glow (isolated vintage arched Wurlitzer surf jukebox neon & bubble tubes)
"""

from __future__ import annotations

import argparse, math, os, sys
import bmesh, bpy
from mathutils import Matrix, Vector

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol, clear_scene,
    drop_unused_images, export_glb, hex_to_linear, reground_z0, tri_count, world_bounds,
)
from lib.pbr_materials import apply_edge_split, make_tinted_glass_mat
from lib.texture_utils import strip_glb_lod1_suffixes
from slices.skyline.coastal_shop_interior import build_interior_and_terrace, build_tiled_terrazzo_floor, closed_glow_box
from slices.skyline.coastal_shop_materials import (
    TV_AWNING, TV_BRASS, TV_GLASS, TV_HVAC, TV_TEAL,
    WV_CREAM, WV_PEACH, WV_PLINTH,
    build_shop_interior_glow_mat, build_shop_sign_mat, build_shop_trim_mat, build_shop_walls_mat,
    export_plaza_textures,
)

X_BACK, X_FRONT, HY = -4.48, 3.44, 5.70
WALL_T, PLINTH_H, FLOOR_Z, G_CEIL, R_SLAB = 0.24, 0.44, 0.02, 3.30, 6.60
DOOR_HY, DOOR_H = 0.90, 2.38
SIGN_X0, SIGN_X1, SIGN_HY, SIGN_Z0, SIGN_Z1 = 3.50, 3.74, 3.16, 3.48, 4.26


def _uv_band(bm: bmesh.types.BMesh, faces, vr: tuple[float, float], scale: float = 0.35) -> None:
    """Continuous U mapping (zero per-vertex modulo folding!) with V clamped inside atlas band."""
    uv = bm.loops.layers.uv.verify()
    v0, vsp = vr[0] + 0.01, max(1e-4, (vr[1] - vr[0]) - 0.02)
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        us, vs = [], []
        for lp in f.loops:
            co = lp.vert.co
            u, v = (co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y))
            us.append(u * scale)
            vs.append(v * scale)
        vmin, vmax = min(vs), max(vs)
        vspan = max(1e-4, vmax - vmin)
        for lp, uu, vv in zip(f.loops, us, vs):
            tv = (vv - vmin) / vspan
            lp[uv].uv = (uu, v0 + tv * vsp)


def _box_uv(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float,
            sx: float, sy: float, vr: tuple[float, float], scale: float = 0.35, bev: float = 0.02) -> None:
    xf = Matrix.Translation((cx, cy, (z0 + z1) * 0.5)) @ Matrix.Diagonal((sx, sy, z1 - z0, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    if bev > 0.0:
        edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
        res = bmesh.ops.bevel(bm, geom=edges, offset=min(bev, min(sx, sy, z1 - z0) * 0.22),
                              segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        vset.update(res.get("verts", ()))
    live = {v for v in vset if v.is_valid}
    faces = [f for f in {f for v in live for f in v.link_faces} if all(v in live for v in f.verts)]
    for f in faces:
        f.smooth = False
    _uv_band(bm, faces, vr, scale)


def _arch_extrude_x(bm: bmesh.types.BMesh, x0: float, x1: float, cy: float, hy: float,
                    z0: float, z_spring: float, r: float, vr: tuple[float, float], segs: int = 8) -> None:
    pts = [(cy - hy, z0), (cy + hy, z0)]
    for i in range(segs + 1):
        a = math.pi * (i / segs)
        pts.append((cy + math.cos(a) * r, z_spring + math.sin(a) * r))
    v0 = [bm.verts.new((x0, y, z)) for y, z in pts]
    v1 = [bm.verts.new((x1, y, z)) for y, z in pts]
    sides = [bm.faces.new((v0[i], v0[(i + 1) % len(pts)], v1[(i + 1) % len(pts)], v1[i])) for i in range(len(pts))]
    faces = sides + [bm.faces.new(list(reversed(v0))), bm.faces.new(v1)]
    for f in faces:
        f.smooth = f in sides and abs(f.normal.z) < 0.85
    _uv_band(bm, faces, vr, 0.35)


def _arch_ring_x(bm: bmesh.types.BMesh, x0: float, x1: float, cy: float, r_in: float, r_out: float,
                 z_spring: float, vr: tuple[float, float], segs: int = 10) -> None:
    n = segs + 1
    oi0, oi1, oo0, oo1 = [], [], [], []
    for i in range(n):
        a = math.pi * (i / segs)
        ca, sa = math.cos(a), math.sin(a)
        oi0.append(bm.verts.new((x0, cy + ca * r_in, z_spring + sa * r_in)))
        oi1.append(bm.verts.new((x1, cy + ca * r_in, z_spring + sa * r_in)))
        oo0.append(bm.verts.new((x0, cy + ca * r_out, z_spring + sa * r_out)))
        oo1.append(bm.verts.new((x1, cy + ca * r_out, z_spring + sa * r_out)))
    faces = []
    for i in range(segs):
        j = i + 1
        faces.append(bm.faces.new((oi1[i], oo1[i], oo1[j], oi1[j])))
        faces.append(bm.faces.new((oo0[i], oi0[i], oi0[j], oo0[j])))
        faces.append(bm.faces.new((oo0[i], oo0[j], oo1[j], oo1[i])))
        faces.append(bm.faces.new((oi1[i], oi1[j], oi0[j], oi0[i])))
    faces.append(bm.faces.new((oo0[0], oo1[0], oi1[0], oi0[0])))
    faces.append(bm.faces.new((oi0[segs], oi1[segs], oo1[segs], oo0[segs])))
    for f in faces:
        f.smooth = abs(f.normal.x) < 0.5
    _uv_band(bm, faces, vr, 0.35)


def _awning_wedge(bm: bmesh.types.BMesh, x0: float, x1: float, y0: float, y1: float,
                  z_top: float, z_bot: float, vr: tuple[float, float]) -> None:
    """Sloped striped canvas awning with smooth rounded scalloped lobes & finished triangular side returns."""
    uv = bm.loops.layers.uv.verify()
    v0, v1 = vr
    lobes = max(3, int(round((y1 - y0) * 1.5)))
    segs = lobes * 5
    ys = [y0 + (y1 - y0) * (i / segs) for i in range(segs + 1)]
    top_v = [bm.verts.new((x0, y, z_top)) for y in ys]
    bot_v = [bm.verts.new((x1, y, z_bot)) for y in ys]
    back_v = [bm.verts.new((x0, y, z_bot)) for y in ys]
    val_v = [bm.verts.new((x1, y, z_bot - 0.14 - 0.10 * math.sqrt(max(0.0, math.sin((i / 5.0) * math.pi % math.pi))))) for i, y in enumerate(ys)]
    vmid = v0 + (v1 - v0) * 0.28
    for i in range(segs):
        ua, ub = (ys[i] - y0) / max(1e-4, y1 - y0), (ys[i + 1] - y0) / max(1e-4, y1 - y0)
        f_top = bm.faces.new((top_v[i], bot_v[i], bot_v[i + 1], top_v[i + 1]))
        for lp, uv_pt in zip(f_top.loops, ((ua, v1), (ua, vmid), (ub, vmid), (ub, v1))):
            lp[uv].uv = uv_pt
        f_val = bm.faces.new((bot_v[i], val_v[i], val_v[i + 1], bot_v[i + 1]))
        f_val.smooth = True
        for lp, uv_pt in zip(f_val.loops, ((ua, vmid), (ua, v0), (ub, v0), (ub, vmid))):
            lp[uv].uv = uv_pt
    for side_y, a_idx in ((y0, 0), (y1, segs)):
        verts = (top_v[a_idx], back_v[a_idx], val_v[a_idx], bot_v[a_idx]) if side_y == y0 else (top_v[a_idx], bot_v[a_idx], val_v[a_idx], back_v[a_idx])
        fs = bm.faces.new(verts)
        for lp in fs.loops:
            lp[uv].uv = (0.04, (v0 + v1) * 0.5)


def _cyl(bm: bmesh.types.BMesh, center: tuple[float, float, float], r: float, depth: float,
         vr: tuple[float, float], segs: int = 12, rot: Matrix | None = None) -> None:
    xf = Matrix.Translation(center) @ (rot if rot is not None else Matrix.Identity(4))
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=depth, matrix=xf)
    faces = list({f for v in res["verts"] for f in v.link_faces})
    for f in faces:
        f.smooth = True
    _uv_band(bm, faces, vr, 0.5)


def _strut(bm: bmesh.types.BMesh, p0: tuple[float, float, float], p1: tuple[float, float, float], t: float, vr: tuple[float, float]) -> None:
    delta = Vector(p1) - Vector(p0)
    if delta.length < 1e-4:
        return
    rot = Vector((0.0, 0.0, 1.0)).rotation_difference(delta.normalized()).to_matrix().to_4x4()
    xf = Matrix.Translation((Vector(p0) + Vector(p1)) * 0.5) @ rot @ Matrix.Diagonal((t, t, delta.length, 1.0))
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf)["verts"])
    _uv_band(bm, [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)], vr, 0.5)


def _finalize(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, do_vcol: bool = True) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if do_vcol:
        apply_edge_split(obj, angle_deg=42.0)
        apply_bevel_and_weighted_normals(obj, width=0.0, weight=62)
        bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.80)
        soften_vcol(obj, ao_floor=0.86, ao_blend=0.25, curv_blend=0.20, height_floor=0.62)
    return obj


def _populate_shell(bm: bmesh.types.BMesh) -> None:
    cx, dx = (X_BACK + X_FRONT) * 0.5, X_FRONT - X_BACK
    # Base plinth + tiled 4x6 speckled terrazzo interior floor (ZERO horizontal stretch!).
    _box_uv(bm, cx, 0.0, 0.0, FLOOR_Z, dx, HY * 2, WV_PLINTH, 0.45, bev=0.0)
    build_tiled_terrazzo_floor(bm, X_BACK + 0.24, X_FRONT - 0.16, -HY + 0.24, HY - 0.24, FLOOR_Z + 0.015, nx=4, ny=6)
    # Rear, side, and front pilasters & base plinths (keep bevels on hero corner/parapet silhouettes).
    _box_uv(bm, X_BACK + WALL_T * 0.5, 0.0, 0.0, R_SLAB, WALL_T, HY * 2, WV_CREAM, bev=0.0)
    for sy in (-1.0, 1.0):
        _box_uv(bm, cx, sy * (HY - WALL_T * 0.5), 0.0, R_SLAB, dx, WALL_T, WV_CREAM, bev=0.0)
        _box_uv(bm, cx, sy * (HY + 0.02), 0.0, PLINTH_H, dx + 0.08, 0.14, WV_PLINTH, bev=0.0)
        _box_uv(bm, X_FRONT - WALL_T * 0.5, sy * 3.30, 0.0, 0.62, WALL_T + 0.06, 4.80, WV_PLINTH, bev=0.0)
        _box_uv(bm, X_FRONT - 0.14, sy * 5.38, 0.0, R_SLAB, 0.38, 0.66, WV_PEACH, bev=0.02)
        _box_uv(bm, X_FRONT - 0.14, sy * 1.12, 0.0, G_CEIL, 0.38, 0.46, WV_PEACH, bev=0.0)
        for wx_s in (-2.05, 1.05):
            _box_uv(bm, wx_s, sy * (HY + 0.05), 4.62, 4.74, 1.42, 0.18, WV_PEACH, bev=0.0)
            _box_uv(bm, wx_s, sy * (HY + 0.05), 1.02, 1.14, 1.66, 0.18, WV_PEACH, bev=0.0)
            _box_uv(bm, wx_s, sy * (HY + 0.05), 2.74, 2.88, 1.66, 0.18, WV_PEACH, bev=0.0)
    for sx_c in (X_BACK + 0.14, X_FRONT - 0.14):
        for sy_c in (-1.0, 1.0):
            _box_uv(bm, sx_c, sy_c * (HY - 0.02), 0.0, R_SLAB, 0.40, 0.44, WV_PEACH, bev=0.02)
    _box_uv(bm, X_BACK - 0.05, 0.0, 0.0, PLINTH_H, 0.16, HY * 2 + 0.08, WV_PLINTH, bev=0.0)
    for ry_p in (-2.9, 0.3, 3.1):
        _box_uv(bm, X_BACK - 0.04, ry_p, 0.0, R_SLAB, 0.18, 0.42, WV_PEACH, bev=0.0)
    _box_uv(bm, X_BACK - 0.04, -1.80, 0.0, 2.28, 0.16, 1.34, WV_PEACH, bev=0.0)
    # Doorway header, 2nd-story wall, belt course, ceiling & roof slab.
    _box_uv(bm, X_FRONT - WALL_T * 0.5, 0.0, DOOR_H, G_CEIL + 0.15, WALL_T + 0.06, 2.24, WV_PEACH, bev=0.0)
    _box_uv(bm, X_FRONT - WALL_T * 0.5, 0.0, G_CEIL + 0.15, R_SLAB, WALL_T, HY * 2, WV_CREAM, bev=0.0)
    _box_uv(bm, cx, 0.0, G_CEIL - 0.04, G_CEIL + 0.24, dx + 0.22, HY * 2 + 0.22, WV_PEACH, bev=0.025)
    _box_uv(bm, cx, 0.0, G_CEIL, G_CEIL + 0.18, dx - 0.16, HY * 2 - 0.16, WV_CREAM, bev=0.0)
    _box_uv(bm, cx, 0.0, R_SLAB - 0.24, R_SLAB, dx, HY * 2, WV_PLINTH, bev=0.0)
    # Stepped Mediterranean-Deco parapet with molded horizontal cornice, corner finials & central arch crest.
    _box_uv(bm, X_FRONT - 0.18, 0.0, R_SLAB, 7.12, 0.48, HY * 2 + 0.18, WV_CREAM, bev=0.025)
    _box_uv(bm, X_FRONT - 0.14, 0.0, 6.86, 6.98, 0.56, HY * 2 + 0.26, WV_PEACH, bev=0.0)
    _box_uv(bm, X_FRONT - 0.18, 0.0, 7.12, 7.72, 0.48, 4.80, WV_PEACH, bev=0.025)
    _arch_extrude_x(bm, X_FRONT - 0.42, X_FRONT + 0.06, 0.0, 1.56, 7.70, 7.70, 1.06, WV_CREAM, segs=12)
    for sy_s in (-1.0, 1.0):
        _arch_extrude_x(bm, X_FRONT - 0.42, X_FRONT + 0.06, sy_s * 3.85, 1.06, 7.10, 7.26, 0.56, WV_PEACH, segs=8)
        _box_uv(bm, X_FRONT - 0.16, sy_s * (HY - 0.04), 7.12, 7.42, 0.46, 0.46, WV_PEACH, bev=0.0)
    _box_uv(bm, X_BACK + 0.18, 0.0, R_SLAB, 7.04, 0.36, HY * 2, WV_CREAM, bev=0.0)
    for sy in (-1.0, 1.0):
        _box_uv(bm, cx, sy * (HY - 0.18), R_SLAB, 7.04, dx, 0.36, WV_CREAM, bev=0.0)
    # Recessed arched 2nd-story window surrounds with projecting sills & keystones.
    for wy in (-3.85, -1.95, 1.95, 3.85):
        _box_uv(bm, X_FRONT + 0.06, wy, 4.60, 4.74, 0.24, 1.50, WV_PEACH, bev=0.0)
        _arch_ring_x(bm, X_FRONT - 0.02, X_FRONT + 0.16, wy, 0.56, 0.74, 5.66, WV_PEACH, segs=10)
        _box_uv(bm, X_FRONT + 0.14, wy, 6.26, 6.46, 0.16, 0.22, WV_CREAM, bev=0.0)
        for sy_j in (-0.64, 0.64):
            _box_uv(bm, X_FRONT + 0.04, wy + sy_j, 4.62, 5.68, 0.22, 0.15, WV_PEACH, bev=0.0)


def _populate_trim(bm: bmesh.types.BMesh) -> None:
    _box_uv(bm, X_FRONT - 0.16, 0.0, 7.08, 7.20, 0.54, HY * 2 + 0.28, TV_TEAL, bev=0.02)
    _box_uv(bm, X_FRONT - 0.16, 0.0, 7.66, 7.78, 0.56, 4.94, TV_TEAL, bev=0.02)
    _arch_ring_x(bm, X_FRONT - 0.43, X_FRONT + 0.08, 0.0, 1.04, 1.16, 7.70, TV_TEAL, segs=14)
    _cyl(bm, (X_FRONT + 0.08, 0.0, 8.04), 0.34, 0.09, TV_BRASS, segs=14, rot=Matrix.Rotation(math.pi * 0.5, 4, "Y"))
    for sy_s in (-1.0, 1.0):
        _arch_ring_x(bm, X_FRONT - 0.41, X_FRONT + 0.06, sy_s * 3.85, 0.54, 0.65, 7.26, TV_TEAL, segs=10)
    _box_uv(bm, X_BACK + 0.18, 0.0, 7.00, 7.10, 0.46, HY * 2 + 0.08, TV_TEAL, bev=0.02)
    for sy_s in (-1.0, 1.0):
        _box_uv(bm, (X_BACK + X_FRONT) * 0.5, sy_s * (HY - 0.18), 7.00, 7.10, X_FRONT - X_BACK + 0.08, 0.48, TV_TEAL, bev=0.02)
        for wx_s in (-2.05, 1.05):
            _box_uv(bm, wx_s, sy_s * (HY + 0.06), 5.38, 5.46, 1.22, 0.07, TV_BRASS, bev=0.0)
            _box_uv(bm, wx_s, sy_s * (HY + 0.06), 4.74, 6.08, 0.09, 0.07, TV_BRASS, bev=0.0)
            _box_uv(bm, wx_s, sy_s * (HY + 0.02), 1.14, 2.74, 1.40, 0.06, TV_GLASS, bev=0.0)
            _box_uv(bm, wx_s, sy_s * (HY + 0.06), 1.14, 2.74, 0.09, 0.09, TV_BRASS, bev=0.0)
            _box_uv(bm, wx_s, sy_s * (HY + 0.06), 1.92, 2.00, 1.46, 0.09, TV_BRASS, bev=0.0)
    for ay0, ay1 in ((-5.18, -1.26), (-1.18, 1.18), (1.26, 5.18)):
        _awning_wedge(bm, X_FRONT, X_FRONT + 1.24, ay0, ay1, 3.24, 2.66, TV_AWNING)
        # Continuous brass header drip rail + thick fascia lip + diagonal wrought-brass rods w/ wall plates.
        _box_uv(bm, X_FRONT + 0.04, (ay0 + ay1) * 0.5, 3.22, 3.29, 0.10, (ay1 - ay0) + 0.06, TV_BRASS, bev=0.0)
        _box_uv(bm, X_FRONT + 1.23, (ay0 + ay1) * 0.5, 2.63, 2.68, 0.04, (ay1 - ay0) + 0.02, TV_BRASS, bev=0.0)
        for sy_st in (ay0 + 0.28, ay1 - 0.28):
            _box_uv(bm, X_FRONT + 0.02, sy_st, 2.34, 2.54, 0.08, 0.14, TV_BRASS, bev=0.0)
            _strut(bm, (X_FRONT + 0.04, sy_st, 2.44), (X_FRONT + 1.18, sy_st, 2.68), 0.045, TV_BRASS)
            _box_uv(bm, X_FRONT + 1.18, sy_st, 2.62, 2.71, 0.06, 0.08, TV_BRASS, bev=0.0)
    for wy in (-3.30, 3.30):
        _box_uv(bm, X_FRONT - 0.05, wy, 0.62, 0.72, 0.14, 3.88, TV_BRASS, bev=0.0)
        _box_uv(bm, X_FRONT - 0.05, wy, 2.86, 2.98, 0.14, 3.88, TV_BRASS, bev=0.0)
        for m_off in (-1.88, -0.62, 0.62, 1.88):
            _box_uv(bm, X_FRONT - 0.05, wy + m_off, 0.62, 2.96, 0.14, 0.09, TV_BRASS, bev=0.0)
    _box_uv(bm, X_FRONT - 0.06, 0.0, DOOR_H - 0.04, DOOR_H + 0.08, 0.24, DOOR_HY * 2 + 0.18, TV_BRASS, bev=0.0)
    for sy_d in (-DOOR_HY - 0.05, DOOR_HY + 0.05):
        _box_uv(bm, X_FRONT - 0.06, sy_d, 0.0, DOOR_H + 0.08, 0.24, 0.10, TV_BRASS, bev=0.0)
    # Detailed brass wall sconces (mounting plate, conical cap, bottom finial & corner cage bars).
    for sc_y in (-5.35, -1.12, 1.12, 5.35):
        _box_uv(bm, X_FRONT + 0.07, sc_y, 1.72, 2.12, 0.10, 0.16, TV_BRASS, bev=0.0)
        _box_uv(bm, X_FRONT + 0.16, sc_y, 2.10, 2.19, 0.18, 0.22, TV_BRASS, bev=0.0)
        _box_uv(bm, X_FRONT + 0.16, sc_y, 1.66, 1.74, 0.16, 0.18, TV_BRASS, bev=0.0)
        for bar_y in (-0.075, 0.075):
            _box_uv(bm, X_FRONT + 0.22, sc_y + bar_y, 1.74, 2.10, 0.025, 0.025, TV_BRASS, bev=0.0)
    for wy in (-3.85, -1.95, 1.95, 3.85):
        _box_uv(bm, X_FRONT + 0.08, wy, 5.36, 5.43, 0.07, 1.12, TV_BRASS, bev=0.0)
        _box_uv(bm, X_FRONT + 0.08, wy, 4.74, 6.20, 0.07, 0.07, TV_BRASS, bev=0.0)
    _box_uv(bm, SIGN_X0 - 0.03, 0.0, SIGN_Z0 - 0.08, SIGN_Z1 + 0.08, 0.14, SIGN_HY * 2 + 0.22, TV_BRASS, bev=0.02)
    # Rear contrasting teal service door + concrete step + canopy + bulkhead lamp + HVAC conduit.
    _box_uv(bm, X_BACK - 0.42, -1.80, 0.0, 0.14, 0.84, 1.56, TV_HVAC, bev=0.015)
    _box_uv(bm, X_BACK - 0.11, -1.80, 0.14, 2.22, 0.10, 1.12, TV_TEAL, bev=0.0)
    _box_uv(bm, X_BACK - 0.16, -1.80, 0.14, 0.44, 0.04, 1.02, TV_BRASS, bev=0.0)
    _box_uv(bm, X_BACK - 0.18, -1.36, 0.96, 1.24, 0.06, 0.06, TV_BRASS, bev=0.0)
    _box_uv(bm, X_BACK - 0.38, -1.80, 2.30, 2.42, 0.74, 1.56, TV_TEAL, bev=0.015)
    _box_uv(bm, X_BACK - 0.16, -0.92, 2.02, 2.24, 0.14, 0.22, TV_BRASS, bev=0.0)
    _box_uv(bm, X_BACK - 0.18, 1.85, 1.35, 2.15, 0.38, 0.96, TV_HVAC, bev=0.015)
    _cyl(bm, (X_BACK - 0.12, -0.35, 3.20), 0.04, 6.20, TV_HVAC, segs=6)
    # Rooftop HVAC condenser moved forward to catch street-level silhouette (matching ref-hero.jpg).
    _box_uv(bm, 0.65, 2.35, R_SLAB, R_SLAB + 1.06, 1.52, 1.92, TV_HVAC, 0.42, bev=0.03)
    _cyl(bm, (0.65, 2.35, R_SLAB + 1.10), 0.48, 0.16, TV_BRASS, segs=14)
    _cyl(bm, (0.65, 2.35, R_SLAB + 1.19), 0.36, 0.05, TV_GLASS, segs=12)
    for lv in range(4):
        _box_uv(bm, 1.43, 2.35, R_SLAB + 0.24 + lv * 0.18, R_SLAB + 0.29 + lv * 0.18, 0.06, 1.42, TV_BRASS, bev=0.0)
    _box_uv(bm, -2.55, -2.25, R_SLAB, R_SLAB + 0.34, 1.35, 1.35, TV_HVAC, 0.42, bev=0.0)


def _populate_glow(bm: bmesh.types.BMesh) -> None:
    uv = bm.loops.layers.uv.verify()
    for wy in (-3.85, -1.95, 1.95, 3.85):
        before = set(bm.faces)
        _arch_extrude_x(bm, X_FRONT + 0.02, X_FRONT + 0.055, wy, 0.56, 4.74, 5.66, 0.56, (0.04, 0.46), segs=10)
        for f in set(bm.faces) - before:
            for lp in f.loops:
                co = lp.vert.co
                tu = max(0.0, min(1.0, (co.y - (wy - 0.56)) / 1.12))
                tv = max(0.0, min(1.0, (co.z - 4.74) / 1.50))
                lp[uv].uv = (0.04 + tu * 0.42, 0.04 + tv * 0.42)
    for sy_w in (-1.0, 1.0):
        for wx_s in (-2.05, 1.05):
            closed_glow_box(bm, wx_s, sy_w * (HY + 0.015), 4.74, 6.08, 1.16, 0.03, 0.04, 0.46)
    for sc_y in (-5.35, -1.12, 1.12, 5.35):
        closed_glow_box(bm, X_FRONT + 0.175, sc_y, 1.74, 2.10, 0.04, 0.17, 0.10, 0.36)
    closed_glow_box(bm, -3.45, -2.20, 1.45, 2.08, 0.04, 2.80, 0.06, 0.44)
    closed_glow_box(bm, X_BACK - 0.22, -0.92, 2.06, 2.20, 0.05, 0.16, 0.10, 0.36)


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    for wy in (-3.30, 3.30):
        _box_uv(bm, X_FRONT - 0.09, wy, 0.68, 2.88, 0.02, 3.74, (0.0, 1.0), bev=0.0)
    return _finalize("shop_glass", bm, mat, do_vcol=False)


def _build_sign(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    y0, y1 = -SIGN_HY, SIGN_HY
    _box_uv(bm, (SIGN_X0 + SIGN_X1) * 0.5, 0.0, SIGN_Z0, SIGN_Z1, SIGN_X1 - SIGN_X0, y1 - y0, (0.02, 0.08), 0.1, bev=0.015)
    front = bm.faces.new([
        bm.verts.new((SIGN_X1 + 0.008, y0, SIGN_Z0)),
        bm.verts.new((SIGN_X1 + 0.008, y1, SIGN_Z0)),
        bm.verts.new((SIGN_X1 + 0.008, y1, SIGN_Z1)),
        bm.verts.new((SIGN_X1 + 0.008, y0, SIGN_Z1)),
    ])
    for lp, pt in zip(front.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        lp[uv].uv = pt
    return _finalize("shop_sign", bm, mat, do_vcol=False)


def _export_compact_lod1(out_dir: str, walls_mat: bpy.types.Material, trim_mat: bpy.types.Material,
                         sign_mat: bpy.types.Material, glow_mat: bpy.types.Material) -> str:
    """Export lean exterior-only coastal_shop_lod1.glb (<= 320 KB, 4 meshes, closed-door proxy, 16px stubs)."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for me in list(bpy.data.meshes):
        bpy.data.meshes.remove(me, do_unlink=True)
    bm_w, bm_t, bm_g = bmesh.new(), bmesh.new(), bmesh.new()
    _populate_shell(bm_w)
    _populate_trim(bm_t)
    # Closed brass-and-glass doorway + ground display glazing proxy baked into trim for solid LOD1 silhouette.
    _box_uv(bm_t, X_FRONT - 0.14, 0.0, 0.04, DOOR_H, 0.12, DOOR_HY * 2.0, TV_GLASS, bev=0.0)
    _box_uv(bm_t, X_FRONT - 0.10, 0.0, 0.04, 0.34, 0.06, DOOR_HY * 2.0, TV_BRASS, bev=0.0)
    _box_uv(bm_t, X_FRONT - 0.10, 0.0, 0.04, DOOR_H, 0.06, 0.08, TV_BRASS, bev=0.0)
    for wy in (-3.30, 3.30):
        _box_uv(bm_t, X_FRONT - 0.09, wy, 0.68, 2.88, 0.04, 3.74, TV_GLASS, bev=0.0)
    _populate_glow(bm_g)
    lod_objs = [
        _finalize("shop_walls", bm_w, walls_mat, do_vcol=False),
        _finalize("shop_trim", bm_t, trim_mat, do_vcol=False),
        _build_sign(sign_mat),
        _finalize("shop_interior_glow", bm_g, glow_mat, do_vcol=False),
    ]
    reground_z0(lod_objs)
    for im in bpy.data.images:
        if im.has_data and (im.size[0] > 16 or im.size[1] > 16):
            im.scale(16, 16)
            im.pack()
    lod1_path = os.path.join(out_dir, "coastal_shop_lod1.glb")
    export_glb(lod1_path, textures_max=False, export_vertex_color="NONE")
    strip_glb_lod1_suffixes(lod1_path)
    return lod1_path


def build_coastal_shop(out_dir: str) -> None:
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    export_plaza_textures(out_dir)
    bm_walls, bm_trim, bm_glow, bm_juke = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    _populate_shell(bm_walls)
    _populate_trim(bm_trim)
    _populate_glow(bm_glow)
    build_interior_and_terrace(bm_walls, bm_trim, bm_glow, bm_juke, _box_uv, _cyl, _arch_ring_x, FLOOR_Z, G_CEIL, X_FRONT)
    walls_mat, trim_mat = build_shop_walls_mat(), build_shop_trim_mat()
    sign_mat, glow_mat = build_shop_sign_mat(), build_shop_interior_glow_mat()
    juke_mat = glow_mat.copy()
    juke_mat.name = "shop_jukebox_glow_pbr"
    glass_mat = make_tinted_glass_mat("shop_glass_mat", color=hex_to_linear("#1d3244"), roughness=0.05, alpha=0.26)
    objs = [
        _finalize("shop_walls", bm_walls, walls_mat, do_vcol=True),
        _finalize("shop_trim", bm_trim, trim_mat, do_vcol=True),
        _build_glass(glass_mat),
        _build_sign(sign_mat),
        _finalize("shop_interior_glow", bm_glow, glow_mat, do_vcol=False),
        _finalize("shop_jukebox_glow", bm_juke, juke_mat, do_vcol=False),
    ]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "coastal_shop.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds(objs)
    full_tris = sum(tri_count(o) for o in objs)
    obj_names = [o.name for o in objs]
    mat_count = len(bpy.data.materials)
    lod1_path = _export_compact_lod1(out_dir, walls_mat, trim_mat, sign_mat, glow_mat)
    print(f"COASTAL_SHOP | objs={obj_names} | mats={mat_count} | tris={full_tris} | "
          f"dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | minZ={bmin[2]:.4f} | "
          f"bytes={os.path.getsize(out_path):,} | lod1_bytes={os.path.getsize(lod1_path):,}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Build coastal_shop.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_coastal_shop(os.path.abspath(p.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []).out_dir))
