"""Blender 5.3 builder for the 4-story Streamline Moderne Coastal Apartments (coral_palms_apt.glb).

Front facade faces Blender +X (glTF +X / East). Exports 6 meshes (5 base PBR textures, 0 extra VRAM for sconces):
- apt_walls (cream/seafoam stucco, rounded balconies, marble vestibule, cedar water tower, coral plinth)
- apt_trim (sage-teal speed bands/coping, brushed brass nautical rails/mailboxes/intercom, steel water-tower legs)
- apt_glass (translucent reflective ground-floor lobby glazing revealing marble vestibule)
- apt_sign (crisp SDF 'CORAL PALMS' coral neon canopy sign)
- apt_window_glow (per-unit varied night apartment windows w/ blinds, porthole glow & lobby sconces)
- apt_sconce_l / apt_sconce_r (isolated left/right exterior doorway globe sconces sharing glow_mat)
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
from slices.skyline.coral_palms_apt_interior import add_fern_rosette, build_lobby_interior, build_tiled_marble_floor
from slices.skyline.coral_palms_apt_materials import (
    TV_BRASS, TV_GLASS, TV_SAGE, TV_STEEL,
    WV_CEDAR, WV_CREAM, WV_PLINTH, WV_SEAFOAM,
    build_apt_sign_mat, build_apt_trim_mat, build_apt_walls_mat, build_apt_window_glow_mat,
)

X_BACK, X_FRONT, HY = -4.50, 3.90, 5.60
WALL_T, PLINTH_H, FLOOR_Z = 0.24, 0.44, 0.035
LOBBY_H, FLOOR_H = 3.40, 3.10
ROOF_Z = LOBBY_H + FLOOR_H * 3.0  # 12.70m
PARAPET_Z = 13.55
DOOR_HY, DOOR_H = 0.90, 2.38


def _uv_band(
    bm: bmesh.types.BMesh, faces, vr: tuple[float, float], scale: float = 0.30,
    u_range: tuple[float, float] | None = None,
) -> None:
    uv = bm.loops.layers.uv.verify()
    v0, vsp = vr[0] + 0.01, max(1e-4, (vr[1] - vr[0]) - 0.02)
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        us, vs = [], []
        for lp in f.loops:
            co = lp.vert.co
            u, v = (co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y))
            us.append(u * scale); vs.append(v * scale)
        umin, umax = min(us), max(us)
        vmin, vmax = min(vs), max(vs)
        uspan = max(1e-4, umax - umin)
        vspan = max(1e-4, vmax - vmin)
        for lp, uu, vv in zip(f.loops, us, vs):
            out_u = (u_range[0] + ((uu - umin) / uspan) * (u_range[1] - u_range[0])) if u_range is not None else uu
            lp[uv].uv = (out_u, v0 + ((vv - vmin) / vspan) * vsp)


def _box_uv(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float,
            sx: float, sy: float, vr: tuple[float, float], scale: float = 0.30, bev: float = 0.0,
            u_range: tuple[float, float] | None = None) -> None:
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
    _uv_band(bm, faces, vr, scale, u_range=u_range)


def _cyl(bm: bmesh.types.BMesh, center: tuple[float, float, float], r: float, d: float,
         vr: tuple[float, float], segs: int = 8, rot: Matrix | None = None, r2: float | None = None) -> None:
    xf = Matrix.Translation(center) @ (rot if rot is not None else Matrix.Identity(4))
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r,
                                radius2=r if r2 is None else r2, depth=d, matrix=xf)
    faces = list({f for v in res["verts"] for f in v.link_faces})
    for f in faces:
        f.smooth = segs >= 8 and abs(f.normal.z) < 0.8
    _uv_band(bm, faces, vr, 0.45)


def _win_glow_quad(bm: bmesh.types.BMesh, x: float, cy: float, z0: float, z1: float, hy_w: float, slot: int,
                   facing_x: float = 1.0) -> None:
    """Emit a window pane mapped to one of the 8 varied residential cells in apt_window_glow_pbr."""
    uv = bm.loops.layers.uv.verify()
    col, row = slot % 4, (slot // 4) % 2
    u0, u1 = col * 0.25 + 0.025, (col + 1) * 0.25 - 0.025
    v0, v1 = 0.52 + row * 0.23 + 0.02, 0.52 + (row + 1) * 0.23 - 0.02
    if facing_x >= 0:
        vs = [bm.verts.new((x, cy - hy_w, z0)), bm.verts.new((x, cy + hy_w, z0)),
              bm.verts.new((x, cy + hy_w, z1)), bm.verts.new((x, cy - hy_w, z1))]
    else:
        vs = [bm.verts.new((x, cy + hy_w, z0)), bm.verts.new((x, cy - hy_w, z0)),
              bm.verts.new((x, cy - hy_w, z1)), bm.verts.new((x, cy + hy_w, z1))]
    f = bm.faces.new(vs)
    for lp, pt in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        lp[uv].uv = pt


def _frame_bars_x(bm: bmesh.types.BMesh, x_wall: float, cy: float, z0: float, z1: float, hy_w: float, depth: float, vr: tuple[float, float], sgn: float) -> None:
    """4 perimeter frame bars forming a real recessed window pocket casting crisp bevel shadows."""
    xc = x_wall + sgn * depth * 0.5
    t = 0.09
    _box_uv(bm, xc, cy, z0, z0 + t, depth, hy_w * 2.0 + t * 2.0, vr, 0.45)
    _box_uv(bm, xc, cy, z1 - t, z1, depth, hy_w * 2.0 + t * 2.0, vr, 0.45)
    _box_uv(bm, xc, cy - hy_w - t * 0.5, z0 + t, z1 - t, depth, t, vr, 0.45)
    _box_uv(bm, xc, cy + hy_w + t * 0.5, z0 + t, z1 - t, depth, t, vr, 0.45)


def _balcony_slab_and_rail(bm_w: bmesh.types.BMesh, bm_t: bmesh.types.BMesh, z_slab: float, y_s: float, y_e: float, x_out: float, side_sgn: float, is_lod1: bool = False) -> None:
    """Cantilevered Streamline Moderne wrap-around corner balcony slab + curved brass nautical railing."""
    yc = (y_s + y_e) * 0.5
    sy = y_e - y_s
    x_wrap = 2.65
    bev = 0.0
    _box_uv(bm_w, (X_FRONT + x_out) * 0.5, yc, z_slab - 0.12, z_slab + 0.08, x_out - X_FRONT + 0.14, sy, WV_CREAM, 0.30, bev=bev)
    _box_uv(bm_t, x_out + 0.02, yc, z_slab - 0.14, z_slab + 0.05, 0.12, sy + 0.10, TV_SAGE, 0.45)
    y_out = y_s if side_sgn < 0 else y_e
    y_in = y_e if side_sgn < 0 else y_s
    _box_uv(bm_w, X_FRONT - x_wrap * 0.5, y_out + side_sgn * 0.34, z_slab - 0.12, z_slab + 0.08, x_wrap, 0.72, WV_CREAM, 0.30, bev=bev)
    c_segs = 8
    _cyl(bm_w, (X_FRONT - 0.04, y_out - side_sgn * 0.12, z_slab - 0.02), 0.96, 0.20, WV_CREAM, segs=c_segs)
    _cyl(bm_t, (X_FRONT - 0.04, y_out - side_sgn * 0.12, z_slab - 0.045), 1.02, 0.19, TV_SAGE, segs=c_segs)
    _box_uv(bm_t, X_FRONT - x_wrap * 0.5, y_out + side_sgn * 0.72, z_slab - 0.14, z_slab + 0.05, x_wrap + 0.08, 0.10, TV_SAGE, 0.45)
    _box_uv(bm_t, (X_FRONT + x_out) * 0.5, y_in, z_slab - 0.14, z_slab + 0.05, x_out - X_FRONT + 0.06, 0.10, TV_SAGE, 0.45)
    if is_lod1:
        _box_uv(bm_t, x_out - 0.05, yc, z_slab + 0.94, z_slab + 1.02, 0.05, sy - 0.06, TV_BRASS, 0.45)
        _box_uv(bm_t, x_out - 0.05, yc, z_slab + 0.52, z_slab + 0.58, 0.04, sy - 0.06, TV_BRASS, 0.45)
        return
    rot_x = Matrix.Rotation(math.pi * 0.5, 4, "X")
    rot_y = Matrix.Rotation(math.pi * 0.5, 4, "Y")
    for rz in (z_slab + 0.48, z_slab + 0.76, z_slab + 1.00):
        _cyl(bm_t, (x_out - 0.05, yc, rz), 0.026, sy - 0.08, TV_BRASS, segs=4, rot=rot_x)
        _cyl(bm_t, ((X_FRONT + x_out - 0.05) * 0.5, y_in - side_sgn * 0.06, rz), 0.024, x_out - X_FRONT - 0.04, TV_BRASS, segs=4, rot=rot_y)
        _cyl(bm_t, (X_FRONT - x_wrap * 0.5, y_out + side_sgn * 0.62, rz), 0.024, x_wrap, TV_BRASS, segs=4, rot=rot_y)
    n_arc = 4
    for si in range(n_arc):
        a0 = (si / float(n_arc)) * (math.pi * 0.5)
        a1 = ((si + 1) / float(n_arc)) * (math.pi * 0.5)
        r_rail = 0.92
        p0 = Vector((X_FRONT - 0.04 + math.cos(a0) * r_rail, y_out - side_sgn * 0.12 + side_sgn * math.sin(a0) * r_rail, z_slab + 1.00))
        p1 = Vector((X_FRONT - 0.04 + math.cos(a1) * r_rail, y_out - side_sgn * 0.12 + side_sgn * math.sin(a1) * r_rail, z_slab + 1.00))
        vec = p1 - p0
        rot = vec.to_track_quat("Z", "Y").to_matrix().to_4x4()
        for dz in (0.0, -0.24, -0.52):
            _cyl(bm_t, tuple((p0 + p1) * 0.5 + Vector((0, 0, dz))), 0.024, vec.length + 0.02, TV_BRASS, segs=4, rot=rot)
    for p_i in range(3):
        py = y_s + 0.12 + (sy - 0.24) * (p_i / 2.0)
        _cyl(bm_t, (x_out - 0.05, py, z_slab + 0.54), 0.022, 0.94, TV_BRASS, segs=4)
    _cyl(bm_t, (X_FRONT - x_wrap + 0.08, y_out + side_sgn * 0.62, z_slab + 0.54), 0.022, 0.94, TV_BRASS, segs=4)


def _populate_water_tower(bm_w: bmesh.types.BMesh, bm_t: bmesh.types.BMesh, is_lod1: bool = False) -> None:
    """Iconic rooftop weathered cedar-stave water tower shifted forward & raised so it crowns street hero views."""
    cx, cy, z_base = 1.85, 2.55, ROOF_Z
    z_deck = z_base + 1.95
    corners = [Vector((cx + sx * 1.10, cy + sy * 1.10, z_base)) for sx in (-1, 1) for sy in (-1, 1)]
    tops = [Vector((cx + sx * 0.88, cy + sy * 0.88, z_deck)) for sx in (-1, 1) for sy in (-1, 1)]
    leg_segs = 4 if is_lod1 else 6
    for p0, p1 in zip(corners, tops):
        vec = p1 - p0
        _cyl(bm_t, tuple((p0 + p1) * 0.5), 0.072, vec.length, TV_STEEL, segs=leg_segs, rot=vec.to_track_quat("Z", "Y").to_matrix().to_4x4())
    if not is_lod1:
        for a, b in ((0, 1), (2, 3), (0, 2), (1, 3)):
            for p0, p1 in ((corners[a], tops[b]), (corners[b], tops[a])):
                vec = p1 - p0
                _cyl(bm_t, tuple((p0 + p1) * 0.5), 0.028, vec.length, TV_STEEL, segs=4, rot=vec.to_track_quat("Z", "Y").to_matrix().to_4x4())
    _box_uv(bm_t, cx, cy, z_deck - 0.10, z_deck + 0.10, 2.42, 2.42, TV_STEEL, 0.45)
    t_segs = 10 if is_lod1 else 12
    _cyl(bm_w, (cx, cy, z_deck + 1.12), 1.32, 2.12, WV_CEDAR, segs=t_segs, r2=1.24)
    for hz in ((z_deck + 0.45, z_deck + 1.55) if is_lod1 else (z_deck + 0.22, z_deck + 0.64, z_deck + 1.08, z_deck + 1.52, z_deck + 1.94)):
        _cyl(bm_t, (cx, cy, hz), 1.335, 0.06, TV_STEEL, segs=t_segs, r2=1.325)
    _cyl(bm_t, (cx, cy, z_deck + 2.58), 1.48, 0.88, TV_SAGE, segs=t_segs, r2=0.08)
    _cyl(bm_t, (cx, cy, z_deck + 3.16), 0.055, 0.46, TV_BRASS, segs=6, r2=0.02)
    if not is_lod1:
        for ly in (cy - 0.20, cy + 0.20):
            _cyl(bm_t, (cx + 1.38, ly, z_deck + 1.05), 0.024, 2.20, TV_STEEL, segs=5)
        rot_x = Matrix.Rotation(math.pi * 0.5, 4, "X")
        for rz_i in range(6):
            _cyl(bm_t, (cx + 1.38, cy, z_deck + 0.18 + rz_i * 0.34), 0.016, 0.40, TV_STEEL, segs=4, rot=rot_x)
    _box_uv(bm_w, -1.65, -2.15, ROOF_Z, ROOF_Z + 1.15, 2.90, 2.60, WV_CREAM, 0.30)
    _box_uv(bm_t, -1.65, -2.15, ROOF_Z + 1.15, ROOF_Z + 1.28, 3.04, 2.74, TV_SAGE, 0.45)
    _box_uv(bm_t, 1.35, -2.40, ROOF_Z, ROOF_Z + 0.58, 1.65, 1.45, TV_STEEL, 0.45)


def _populate_shell(bm_w: bmesh.types.BMesh, is_lod1: bool = False) -> None:
    # Coral stone base plinth: solid on LOD1, thin exterior skirting walls on LOD0 so lobby marble floor shows!
    if is_lod1:
        _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, 0.0, 0.0, PLINTH_H, X_FRONT - X_BACK + 0.12, HY * 2.0 + 0.12, WV_PLINTH, 0.35)
    else:
        _box_uv(bm_w, X_BACK + WALL_T * 0.5 - 0.03, 0.0, 0.0, PLINTH_H, WALL_T + 0.06, HY * 2.0 + 0.12, WV_PLINTH, 0.35)
        for sy in (-HY + WALL_T * 0.5 - 0.03, HY - WALL_T * 0.5 + 0.03):
            _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, sy, 0.0, PLINTH_H, X_FRONT - X_BACK + 0.12, WALL_T + 0.06, WV_PLINTH, 0.35)
    # Lobby floor & recessed back/side walls (solid outer box on LOD1 to save interior tris).
    if is_lod1:
        _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, 0.0, PLINTH_H, LOBBY_H, X_FRONT - X_BACK, HY * 2.0, WV_CREAM, 0.30)
    else:
        build_tiled_marble_floor(bm_w, X_BACK + 0.18, X_FRONT - 0.02, -HY + 0.18, HY - 0.18, FLOOR_Z)
        _box_uv(bm_w, X_BACK + WALL_T * 0.5, 0.0, PLINTH_H, LOBBY_H, WALL_T, HY * 2.0, WV_CREAM, 0.30)
        for sy in (-HY + WALL_T * 0.5, HY - WALL_T * 0.5):
            _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, sy, PLINTH_H, LOBBY_H, X_FRONT - X_BACK, WALL_T, WV_CREAM, 0.30)
        # Front ground lobby flanking piers leaving wide glazed windows & central 1.8m double doorway.
        for sy in (-HY + 0.45, -1.20, 1.20, HY - 0.45):
            _box_uv(bm_w, X_FRONT - WALL_T * 0.5, sy, 0.0, LOBBY_H, WALL_T + 0.08, 0.62 if abs(sy) < 2.0 else 0.90, WV_CREAM, 0.30, bev=0.02 if abs(sy) < 2.0 else 0.0)
        for wy in (-3.35, 3.35):
            _box_uv(bm_w, X_FRONT - WALL_T * 0.5, wy, 0.0, 0.66, WALL_T, 3.70, WV_PLINTH, 0.35)
        _box_uv(bm_w, X_FRONT - WALL_T * 0.5, 0.0, DOOR_H, LOBBY_H, WALL_T, 2.02, WV_CREAM, 0.30)
        # Lobby ceiling slab.
        _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, 0.0, LOBBY_H - 0.14, LOBBY_H, X_FRONT - X_BACK, HY * 2.0, WV_CREAM, 0.30)

    # Upper 3 residential stories: true tangential rounded-corner Streamline Moderne monolith (zero protruding box corners).
    _box_uv(bm_w, (X_BACK + (X_FRONT - 0.92)) * 0.5, 0.0, LOBBY_H, ROOF_Z, (X_FRONT - 0.92) - X_BACK, HY * 2.0, WV_CREAM, 0.28)
    _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, 0.0, LOBBY_H, ROOF_Z, X_FRONT - X_BACK, (HY - 0.92) * 2.0, WV_CREAM, 0.28)
    for sy in (-(HY - 0.92), HY - 0.92):
        _cyl(bm_w, (X_FRONT - 0.92, sy, (LOBBY_H + ROOF_Z) * 0.5), 0.92, ROOF_Z - LOBBY_H, WV_CREAM, segs=12)
    # Central vertical seafoam Streamline Moderne stairwell bay protruding slightly on front facade.
    _box_uv(bm_w, X_FRONT + 0.14, 0.0, DOOR_H + 0.90, PARAPET_Z + 0.55, 0.42, 2.15, WV_SEAFOAM, 0.28, bev=0.02)
    # Recessed weathered roof deck (WV_PLINTH) surrounded by 4 cream parapet rim walls!
    _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, 0.0, ROOF_Z - 0.08, ROOF_Z + 0.02, X_FRONT - X_BACK, HY * 2.0, WV_PLINTH, 0.35)
    pt = 0.34
    _box_uv(bm_w, X_FRONT - pt * 0.5, 0.0, ROOF_Z, PARAPET_Z, pt, HY * 2.0, WV_CREAM, 0.30)
    _box_uv(bm_w, X_BACK + pt * 0.5, 0.0, ROOF_Z, PARAPET_Z, pt, HY * 2.0, WV_CREAM, 0.30)
    for sy in (-HY + pt * 0.5, HY - pt * 0.5):
        _box_uv(bm_w, (X_BACK + X_FRONT) * 0.5, sy, ROOF_Z, PARAPET_Z, X_FRONT - X_BACK, pt, WV_CREAM, 0.30)
    # Rear concrete service step.
    _box_uv(bm_w, X_BACK - 0.36, -1.60, 0.0, 0.18, 0.78, 1.56, WV_PLINTH, 0.40)


def _populate_trim_and_glow(bm_w: bmesh.types.BMesh, bm_t: bmesh.types.BMesh, bm_g: bmesh.types.BMesh,
                            bm_sconce_l: bmesh.types.BMesh | None, bm_sconce_r: bmesh.types.BMesh | None,
                            is_lod1: bool = False) -> None:
    # 4 sage-teal perimeter parapet coping rails (open recessed deck visible in Elevated Top 3/4!).
    ct, ch = 0.44, 0.14
    _box_uv(bm_t, X_FRONT - 0.17, 0.0, PARAPET_Z, PARAPET_Z + ch, ct, HY * 2.0 + 0.24, TV_SAGE, 0.45)
    _box_uv(bm_t, X_BACK + 0.17, 0.0, PARAPET_Z, PARAPET_Z + ch, ct, HY * 2.0 + 0.24, TV_SAGE, 0.45)
    for sy in (-HY + 0.17, HY - 0.17):
        _box_uv(bm_t, (X_BACK + X_FRONT) * 0.5, sy, PARAPET_Z, PARAPET_Z + ch, X_FRONT - X_BACK + 0.24, ct, TV_SAGE, 0.45)
    _box_uv(bm_t, X_FRONT + 0.14, 0.0, PARAPET_Z + 0.55, PARAPET_Z + 0.70, 0.52, 2.28, TV_SAGE, 0.45)
    # Entrance cantilevered brass-edged canopy.
    _box_uv(bm_t, X_FRONT + 0.46, 0.0, 2.86, 3.16, 1.15, 5.40, TV_SAGE, 0.45, bev=0.02)
    _box_uv(bm_t, X_FRONT + 1.02, 0.0, 2.94, 3.12, 0.08, 5.48, TV_BRASS, 0.50)
    # 3 cantilevered wrap-around balconies per side (floors 2, 3, 4) with recessed 4-bar window frames!
    for fi in range(3):
        z_fl = LOBBY_H + fi * FLOOR_H
        for y0, y1, sgn in ((-HY + 0.22, -1.35, -1.0), (1.35, HY - 0.22, 1.0)):
            _balcony_slab_and_rail(bm_w, bm_t, z_fl, y0, y1, X_FRONT + 0.88, sgn, is_lod1=is_lod1)
            wy = (y0 + y1) * 0.5
            _frame_bars_x(bm_t, X_FRONT, wy, z_fl + 0.72, z_fl + 2.48, 1.26, 0.14, TV_BRASS, 1.0)
            _win_glow_quad(bm_g, X_FRONT + 0.03, wy, z_fl + 0.80, z_fl + 2.40, 1.26, fi * 2 + (0 if y0 < 0 else 1), 1.0)
        # Central stairwell circular porthole window + brushed-brass bezel + planar UV glow disc.
        rot_y = Matrix.Rotation(math.pi * 0.5, 4, "Y")
        pz = z_fl + 1.62
        _cyl(bm_t, (X_FRONT + 0.35, 0.0, pz), 0.44, 0.10, TV_BRASS, segs=14 if is_lod1 else 22, rot=rot_y)
        res_ph = bmesh.ops.create_cone(
            bm_g, cap_ends=True, cap_tris=False, segments=12 if is_lod1 else 18, radius1=0.36, radius2=0.36, depth=0.03,
            matrix=Matrix.Translation((X_FRONT + 0.405, 0.0, pz)) @ rot_y,
        )
        uv_g = bm_g.loops.layers.uv.verify()
        for f in {f for v in res_ph["verts"] for f in v.link_faces}:
            f.smooth = abs(f.normal.x) < 0.5
            for lp in f.loops:
                co = lp.vert.co
                lp[uv_g].uv = (
                    0.24 + max(-1.0, min(1.0, co.y / 0.36)) * 0.18,
                    0.24 + max(-1.0, min(1.0, (co.z - pz) / 0.36)) * 0.18,
                )
    # Ground-floor side speed-band molding & recessed ground-level side windows (clamped to glass half of TV_GLASS!).
    for sy, sgn in ((-HY, -1.0), (HY, 1.0)):
        _box_uv(bm_t, (X_BACK + X_FRONT) * 0.5, sy + sgn * 0.06, LOBBY_H - 0.14, LOBBY_H + 0.06, X_FRONT - X_BACK + 0.14, 0.14, TV_SAGE, 0.45)
        for sx in (-2.0, 1.4):
            _box_uv(bm_t, sx, sy + sgn * 0.04, 1.02, 2.58, 1.62, 0.10, TV_BRASS, 0.45)
            _box_uv(bm_t, sx, sy + sgn * 0.095, 1.10, 2.50, 1.44, 0.03, TV_GLASS, 0.45, u_range=(0.02, 0.46))
    # Ground-floor framed lobby display windows recessed cleanly inside piers (zero coplanar x=3.940 Z-fighting!).
    for wy in (-3.105, 3.105):
        _frame_bars_x(bm_t, X_FRONT - 0.22, wy, 0.66, 2.86, 1.50, 0.18, TV_BRASS, 1.0)
        _box_uv(bm_t, X_FRONT - 0.08, wy, 0.66, 0.74, 0.30, 3.18, TV_SAGE, 0.45)
        for my in (wy - 0.52, wy + 0.52):
            _box_uv(bm_t, X_FRONT - 0.10, my, 0.72, 2.80, 0.08, 0.06, TV_BRASS, 0.45)
        _box_uv(bm_t, X_FRONT - 0.10, wy, 2.28, 2.34, 0.08, 3.12, TV_BRASS, 0.45)
    # Hollow exterior coral-stone planter beds with 4 coping rails, recessed dark mulch bed & cascading 4-seg ferns!
    if not is_lod1:
        for py in (-2.55, 2.55):
            px_c = X_FRONT + 0.46
            _box_uv(bm_w, px_c, py, 0.0, 0.40, 0.74, 1.66, WV_PLINTH, 0.40)
            # 4 perimeter sage coping rails framing an open recessed mulch interior.
            _box_uv(bm_t, px_c + 0.355, py, 0.39, 0.47, 0.11, 1.74, TV_SAGE, 0.45)
            _box_uv(bm_t, px_c - 0.355, py, 0.39, 0.47, 0.11, 1.74, TV_SAGE, 0.45)
            for ey in (py - 0.815, py + 0.815):
                _box_uv(bm_t, px_c, ey, 0.39, 0.47, 0.60, 0.11, TV_SAGE, 0.45)
            _box_uv(bm_w, px_c, py, 0.38, 0.42, 0.60, 1.52, WV_CEDAR, 0.45)
            for oy, ph, sc in ((-0.52, 0.1, 1.15), (-0.16, 0.55, 1.24), (0.20, 0.95, 1.20), (0.52, 1.40, 1.10)):
                add_fern_rosette(bm_t, px_c, py + oy, 0.42, count=5, scale=sc, phase=ph)

    # Side & rear facade windows (recessed 4-bar frames + Deco eyebrow hoods & brass mullions on LOD0!).
    for fi in range(3):
        z_fl = LOBBY_H + fi * FLOOR_H
        for ry in (-3.2, 0.0, 3.2):
            _frame_bars_x(bm_t, X_BACK, ry, z_fl + 0.85, z_fl + 2.35, 0.76, 0.14, TV_SAGE, -1.0)
            _win_glow_quad(bm_g, X_BACK - 0.03, ry, z_fl + 0.92, z_fl + 2.28, 0.76, fi * 3 + int(ry > 0), -1.0)
            if not is_lod1:
                _box_uv(bm_t, X_BACK - 0.12, ry, z_fl + 2.38, z_fl + 2.48, 0.22, 1.88, TV_SAGE, 0.45)
                _box_uv(bm_t, X_BACK - 0.11, ry, z_fl + 1.58, z_fl + 1.63, 0.03, 1.54, TV_BRASS, 0.45)
                _box_uv(bm_t, X_BACK - 0.11, ry, z_fl + 0.92, z_fl + 2.28, 0.03, 0.05, TV_BRASS, 0.45)
        for sx in (-2.0, 1.4):
            for sy, sgn in ((-HY, -1.0), (HY, 1.0)):
                _box_uv(bm_t, sx, sy + sgn * 0.04, z_fl + 0.85, z_fl + 2.35, 1.55, 0.10, TV_SAGE, 0.45)
                _box_uv(bm_t, sx, sy + sgn * 0.095, z_fl + 0.92, z_fl + 2.28, 1.38, 0.03, TV_GLASS, 0.45, u_range=(0.02, 0.46))
                if not is_lod1:
                    _box_uv(bm_t, sx, sy + sgn * 0.12, z_fl + 2.38, z_fl + 2.48, 1.78, 0.22, TV_SAGE, 0.45)
                    _box_uv(bm_t, sx, sy + sgn * 0.11, z_fl + 1.58, z_fl + 1.63, 1.40, 0.03, TV_BRASS, 0.45)
                    _box_uv(bm_t, sx, sy + sgn * 0.11, z_fl + 0.92, z_fl + 2.28, 0.05, 0.03, TV_BRASS, 0.45)
    # Rear service door + hood.
    _box_uv(bm_t, X_BACK - 0.06, -1.60, 0.18, 2.26, 0.12, 0.98, TV_SAGE, 0.45)
    _box_uv(bm_t, X_BACK - 0.24, -1.60, 2.28, 2.40, 0.46, 1.24, TV_BRASS, 0.45)
    _populate_water_tower(bm_w, bm_t, is_lod1=is_lod1)

    # Exterior sconces: split ground-floor pier globes into apt_sconce_l (y=-1.32 -> glTF z=+1.32)
    # and apt_sconce_r (y=+1.32 -> glTF z=-1.32) with stepped brass backplates + collar mounts;
    # upper-floor balcony sconces stay in apt_window_glow so shooting doorway globes leaves floors 2-4 warmly lit!
    rot_s = Matrix.Rotation(math.pi * 0.5, 4, "Y")
    for idx_sc, sz_pos in enumerate(((X_FRONT + 0.08, -1.32, 1.98), (X_FRONT + 0.08, 1.32, 1.98),
                                     (X_FRONT + 0.40, -1.32, 5.20), (X_FRONT + 0.40, 1.32, 5.20),
                                     (X_FRONT + 0.40, -1.32, 8.30), (X_FRONT + 0.40, 1.32, 8.30))):
        is_ground = idx_sc < 2
        if is_ground and not is_lod1:
            target_sc = bm_sconce_l if idx_sc == 0 else bm_sconce_r
        else:
            target_sc = None
        if target_sc is None:
            target_sc = bm_g
        uv_sc = target_sc.loops.layers.uv.verify()
        _box_uv(bm_t, sz_pos[0] - 0.04, sz_pos[1], sz_pos[2] - 0.16, sz_pos[2] + 0.16, 0.06, 0.16, TV_BRASS, 0.5)
        if is_ground and not is_lod1:
            _box_uv(bm_t, sz_pos[0] - 0.01, sz_pos[1], sz_pos[2] - 0.11, sz_pos[2] + 0.11, 0.04, 0.11, TV_BRASS, 0.5)
            _cyl(bm_t, (sz_pos[0] + 0.02, sz_pos[1], sz_pos[2]), 0.098, 0.045, TV_BRASS, segs=8, rot=rot_s)
            _cyl(bm_t, (sz_pos[0] + 0.05, sz_pos[1], sz_pos[2]), 0.048, 0.05, TV_STEEL, segs=6, rot=rot_s)
        sc_c = (sz_pos[0] + 0.09, sz_pos[1], sz_pos[2])
        res = bmesh.ops.create_uvsphere(target_sc, u_segments=8 if is_ground else 6, v_segments=5 if is_ground else 4, radius=0.14, matrix=Matrix.Translation(sc_c))
        for f in {f for v in res["verts"] for f in v.link_faces}:
            f.smooth = True
            for lp in f.loops:
                co = lp.vert.co
                su = 0.5 + ((co.y - sc_c[1]) / 0.30)
                sv = 0.5 + ((co.z - sc_c[2]) / 0.30)
                lp[uv_sc].uv = (0.08 + max(0.0, min(1.0, su)) * 0.32, 0.08 + max(0.0, min(1.0, sv)) * 0.32)


def _build_sign(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    sx0, sx1, shy, sz0, sz1 = X_FRONT + 0.88, X_FRONT + 1.02, 2.52, 3.16, 3.80
    xf = Matrix.Translation(((sx0 + sx1) * 0.5, 0.0, (sz0 + sz1) * 0.5)) @ Matrix.Diagonal((sx1 - sx0, shy * 2.0, sz1 - sz0, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    uv = bm.loops.layers.uv.verify()
    for f in {f for v in res["verts"] for f in v.link_faces}:
        for lp in f.loops:
            co = lp.vert.co
            uu = (co.y + shy) / (2.0 * shy) if f.normal.x > 0.5 else 0.02
            vv = (co.z - sz0) / (sz1 - sz0) if f.normal.x > 0.5 else 0.02
            lp[uv].uv = (max(0.0, min(1.0, uu)), max(0.0, min(1.0, vv)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("apt_sign")
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new("apt_sign", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    for wy in (-3.105, 3.105):
        xf = Matrix.Translation((X_FRONT - 0.11, wy, (0.68 + 2.84) * 0.5)) @ Matrix.Diagonal((0.025, 3.14, 2.16, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("apt_glass")
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new("apt_glass", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def _finalize(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, do_vcol: bool = True) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if do_vcol:
        apply_bevel_and_weighted_normals(obj, width=0.0, weight=60)
        apply_edge_split(obj, 42.0)
        bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.8)
        soften_vcol(obj, ao_floor=0.80, ao_blend=0.28, curv_blend=0.18, height_floor=0.56)
    return obj


def _export_compact_lod1(out_dir: str, walls_mat, trim_mat, sign_mat, glow_mat) -> str:
    """Export lean spike-free exterior-only coral_palms_apt_lod1.glb (<= 320 KB, 4 meshes, 16px stubs)."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for me in list(bpy.data.meshes):
        bpy.data.meshes.remove(me, do_unlink=True)
    bm_w, bm_t, bm_g = bmesh.new(), bmesh.new(), bmesh.new()
    _populate_shell(bm_w, is_lod1=True)
    _populate_trim_and_glow(bm_w, bm_t, bm_g, None, None, is_lod1=True)
    # Closed brass-and-glass doorway + ground display glazing proxy baked into trim.
    _box_uv(bm_t, X_FRONT - 0.04, 0.0, 0.04, DOOR_H, 0.12, DOOR_HY * 2.0, TV_GLASS)
    _box_uv(bm_t, X_FRONT + 0.02, 0.0, 0.04, 0.34, 0.06, DOOR_HY * 2.0, TV_BRASS)
    for wy in (-3.105, 3.105):
        _box_uv(bm_t, X_FRONT + 0.02, wy, 0.68, 2.84, 0.04, 3.14, TV_GLASS)
    reground_z0([
        _finalize("apt_walls", bm_w, walls_mat, do_vcol=False),
        _finalize("apt_trim", bm_t, trim_mat, do_vcol=False),
        _build_sign(sign_mat),
        _finalize("apt_window_glow", bm_g, glow_mat, do_vcol=False),
    ])
    for im in bpy.data.images:
        if im.has_data and (im.size[0] > 16 or im.size[1] > 16):
            im.scale(16, 16)
            im.pack()
    lod1_path = os.path.join(out_dir, "coral_palms_apt_lod1.glb")
    export_glb(lod1_path, textures_max=False, export_vertex_color="NONE")
    strip_glb_lod1_suffixes(lod1_path)
    return lod1_path


def build_coral_palms_apt(out_dir: str) -> None:
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    walls_mat = build_apt_walls_mat()
    trim_mat = build_apt_trim_mat()
    glass_mat = make_tinted_glass_mat("apt_glass_mat", color=hex_to_linear("#182838"), roughness=0.05, alpha=0.28)
    sign_mat = build_apt_sign_mat()
    glow_mat = build_apt_window_glow_mat()

    bm_w, bm_t, bm_g, bm_sc_l, bm_sc_r = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    _populate_shell(bm_w, is_lod1=False)
    _populate_trim_and_glow(bm_w, bm_t, bm_g, bm_sc_l, bm_sc_r, is_lod1=False)
    build_lobby_interior(bm_w, bm_t, bm_g, _box_uv, _cyl, FLOOR_Z, LOBBY_H - 0.14, X_FRONT, X_BACK, HY)

    objs = [
        _finalize("apt_walls", bm_w, walls_mat, do_vcol=True),
        _finalize("apt_trim", bm_t, trim_mat, do_vcol=True),
        _build_glass(glass_mat),
        _build_sign(sign_mat),
        _finalize("apt_window_glow", bm_g, glow_mat, do_vcol=False),
        _finalize("apt_sconce_l", bm_sc_l, glow_mat, do_vcol=False),
        _finalize("apt_sconce_r", bm_sc_r, glow_mat, do_vcol=False),
    ]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "coral_palms_apt.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds(objs)
    tris = sum(tri_count(o) for o in objs)
    lod1_path = _export_compact_lod1(out_dir, walls_mat, trim_mat, sign_mat, glow_mat)
    print(f"CORAL_PALMS_APT | tris={tris} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,} | lod1={os.path.getsize(lod1_path):,}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Build coral_palms_apt.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_coral_palms_apt(os.path.abspath(p.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []).out_dir))
