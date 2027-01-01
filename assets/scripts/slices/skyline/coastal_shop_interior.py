"""Hero walk-in interior & outdoor cafe terrace geometry merged into coastal_shop.glb (0 extra draws)."""

from __future__ import annotations

import math
import bmesh
from mathutils import Matrix, Vector

from slices.skyline.coastal_shop_materials import (
    TV_BRASS, TV_GLASS, TV_HVAC, TV_TEAL,
    WV_CREAM, WV_PEACH, WV_PLINTH, WV_TERRAZZO, WV_WOOD,
)


def _uv_quad(uv, face, u0: float, u1: float, v0: float, v1: float) -> None:
    for lp, pt in zip(face.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        lp[uv].uv = pt


def build_tiled_terrazzo_floor(
    bm_walls: bmesh.types.BMesh, x0: float, x1: float, y0: float, y1: float, z: float,
    nx: int = 4, ny: int = 6,
) -> None:
    """Subdivided 4x6 grid so speckled CC0 terrazzo_tiles maps cleanly with ZERO wrap stretching!"""
    uv = bm_walls.loops.layers.uv.verify()
    v0, v1 = WV_TERRAZZO[0] + 0.015, WV_TERRAZZO[1] - 0.015
    dx, dy = (x1 - x0) / nx, (y1 - y0) / ny
    for ix in range(nx):
        for iy in range(ny):
            ax, bx = x0 + ix * dx, x0 + (ix + 1) * dx
            ay, by = y0 + iy * dy, y0 + (iy + 1) * dy
            f = bm_walls.faces.new((
                bm_walls.verts.new((ax, ay, z)),
                bm_walls.verts.new((bx, ay, z)),
                bm_walls.verts.new((bx, by, z)),
                bm_walls.verts.new((ax, by, z)),
            ))
            f.smooth = False
            _uv_quad(uv, f, 0.02, 0.98, v0, v1)


def closed_glow_box(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, z1: float,
                    sx: float, sy: float, u0: float, u1: float, v0: float = 0.04, v1: float = 0.46) -> None:
    uv = bm.loops.layers.uv.verify()
    xf = Matrix.Translation((cx, cy, (z0 + z1) * 0.5)) @ Matrix.Diagonal((sx, sy, z1 - z0, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    for f in {f for v in res["verts"] for f in v.link_faces}:
        for lp in f.loops:
            co = lp.vert.co
            uu = ((co.y - (cy - sy * 0.5)) / max(1e-4, sy)) if abs(f.normal.x) > 0.5 else ((co.x - (cx - sx * 0.5)) / max(1e-4, sx))
            vv = (co.z - z0) / max(1e-4, z1 - z0)
            lp[uv].uv = (u0 + max(0.0, min(1.0, uu)) * (u1 - u0), v0 + max(0.0, min(1.0, vv)) * (v1 - v0))


def _add_shaped_surfboard(bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, box_uv, cx: float, cy: float, z0: float, z1: float,
                          vr: tuple[float, float], yaw: float = 0.0, lean_x: float = 0.08) -> None:
    """Tapered double-pointed vintage surfboard with teal racing stripe and skeg fin."""
    segs = 5
    rings = []
    rot = Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(lean_x, 4, "Y")
    mid_z = (z0 + z1) * 0.5
    for i in range(segs + 1):
        t = i / segs
        w = 0.05 + 0.21 * math.sin(t * math.pi) ** 0.72
        th = 0.032 + 0.022 * math.sin(t * math.pi)
        zz = (z0 + (z1 - z0) * t) - mid_z
        pts = [(-th, -w, zz), (th, -w, zz), (th, w, zz), (-th, w, zz)]
        rings.append([bm_walls.verts.new(Vector((cx, cy, mid_z)) + (rot @ Vector(p))) for p in pts])
    uv = bm_walls.loops.layers.uv.verify()
    v0, v1 = vr[0] + 0.02, vr[1] - 0.02
    for i in range(segs):
        for k in range(4):
            nk = (k + 1) % 4
            f = bm_walls.faces.new((rings[i][k], rings[i][nk], rings[i + 1][nk], rings[i + 1][k]))
            f.smooth = True
            _uv_quad(uv, f, 0.1, 0.4, v0, v1)
    bm_walls.faces.new(list(reversed(rings[0])))
    bm_walls.faces.new(rings[-1])
    box_uv(bm_walls, cx + 0.06, cy, z0 + 0.18, z0 + 0.36, 0.12, 0.025, vr, 0.5, bev=0.0)
    # Contrasting horizontal & center vintage racing stripes.
    box_uv(bm_trim, cx + 0.045, cy, mid_z - 0.08, mid_z + 0.08, 0.025, 0.42, TV_TEAL, 0.5, bev=0.0)
    box_uv(bm_trim, cx + 0.045, cy, mid_z + 0.14, mid_z + 0.22, 0.025, 0.38, TV_BRASS, 0.5, bev=0.0)


def build_interior_and_terrace(
    bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, bm_glow: bmesh.types.BMesh, bm_juke_glow: bmesh.types.BMesh,
    box_uv, cyl, arch_ring_x, floor_z: float, ceil_z: float, x_front: float,
) -> None:
    """Paneled walnut espresso bar, brass register, espresso machine, Wurlitzer jukebox, pendants & bistro terrace."""
    # 1. Paneled walnut L-counter with dark plinth toe-kick, wainscot ribs & overhanging terrazzo countertop.
    box_uv(bm_walls, -1.95, -2.15, floor_z, floor_z + 0.12, 0.80, 3.74, WV_PLINTH, 0.4, bev=0.0)
    box_uv(bm_walls, -1.95, -2.15, floor_z + 0.12, 1.00, 0.88, 3.80, WV_WOOD, 0.5, bev=0.0)
    for ry in (-3.65, -3.15, -2.65, -2.15, -1.65, -1.15, -0.65):
        box_uv(bm_walls, -1.49, ry, floor_z + 0.20, 0.92, 0.04, 0.08, WV_WOOD, 0.5, bev=0.0)
    box_uv(bm_walls, -2.75, -0.60, floor_z + 0.12, 1.00, 1.65, 0.82, WV_WOOD, 0.5, bev=0.0)
    box_uv(bm_walls, -1.95, -2.15, 1.00, 1.07, 1.04, 3.96, WV_TERRAZZO, 0.6, bev=0.0)
    box_uv(bm_walls, -2.75, -0.60, 1.00, 1.07, 1.78, 0.98, WV_TERRAZZO, 0.6, bev=0.0)
    cyl(bm_trim, (-1.34, -2.15, 0.24), 0.025, 3.68, TV_BRASS, segs=6, rot=Matrix.Rotation(math.pi * 0.5, 4, "X"))
    for fy in (-3.5, -2.15, -0.8):
        box_uv(bm_trim, -1.42, fy, 0.21, 0.26, 0.16, 0.05, TV_BRASS, 0.5, bev=0.0)

    # 2. Back-bar credenza, shelves, ceramic coffee canisters & syrup bottles.
    box_uv(bm_walls, -3.72, -2.20, floor_z, 2.24, 0.42, 3.50, WV_WOOD, 0.5, bev=0.0)
    for sz in (1.38, 1.88):
        box_uv(bm_walls, -3.48, -2.20, sz, sz + 0.04, 0.34, 3.24, WV_WOOD, 0.5, bev=0.0)
    for idx, cy_can in enumerate((-3.30, -2.85, -2.40, -1.55)):
        cyl(bm_trim if idx % 2 == 0 else bm_walls, (-3.48, cy_can, 1.54), 0.075, 0.24,
            TV_BRASS if idx % 2 == 0 else WV_CREAM, segs=6)
    for idx, by in enumerate((-3.15, -2.65, -2.15, -1.65)):
        cyl(bm_trim if idx % 2 == 0 else bm_walls, (-3.48, by, 2.02), 0.04, 0.22,
            TV_TEAL if idx % 2 == 0 else WV_PEACH, segs=5)
        cyl(bm_trim, (-3.48, by, 2.16), 0.018, 0.08, TV_BRASS, segs=5)

    # 3. Vintage Brass Cash Register (stepped housing, sloped key deck, drawer lip, price flag).
    rx, ry = -1.86, -1.35
    box_uv(bm_trim, rx, ry, 1.07, 1.20, 0.44, 0.46, TV_BRASS, 0.5, bev=0.0)
    box_uv(bm_trim, rx + 0.22, ry, 1.09, 1.17, 0.04, 0.36, TV_BRASS, 0.5, bev=0.0)
    box_uv(bm_trim, rx - 0.06, ry, 1.20, 1.44, 0.26, 0.42, TV_BRASS, 0.5, bev=0.0)
    box_uv(bm_trim, rx + 0.08, ry, 1.20, 1.32, 0.14, 0.36, TV_HVAC, 0.5, bev=0.0)
    box_uv(bm_trim, rx - 0.08, ry, 1.44, 1.56, 0.08, 0.26, TV_TEAL, 0.5, bev=0.0)

    # 4. Chrome/Brass Retro Espresso Machine, Coffee Grinder, Cup Stack & Pastry Tray.
    ex, ey = -2.02, -2.75
    box_uv(bm_trim, ex, ey, 1.07, 1.46, 0.50, 0.72, TV_HVAC, 0.5, bev=0.0)
    box_uv(bm_trim, ex + 0.24, ey, 1.07, 1.14, 0.18, 0.68, TV_BRASS, 0.5, bev=0.0)
    for gy in (ey - 0.18, ey + 0.18):
        cyl(bm_trim, (ex + 0.28, gy, 1.32), 0.06, 0.12, TV_BRASS, segs=6)
        box_uv(bm_walls, ex + 0.38, gy, 1.28, 1.32, 0.18, 0.035, WV_WOOD, 0.5, bev=0.0)
    for cy_cup in (ey - 0.20, ey, ey + 0.20):
        cyl(bm_walls, (ex - 0.04, cy_cup, 1.51), 0.045, 0.10, WV_CREAM, segs=5)
    # Coffee grinder beside espresso machine + pastry display tray + cup stack.
    cyl(bm_trim, (ex, ey - 0.60, 1.22), 0.085, 0.30, TV_HVAC, segs=6)
    cyl(bm_walls, (ex, ey - 0.60, 1.42), 0.11, 0.14, WV_PEACH, segs=6)
    box_uv(bm_walls, -1.78, -0.68, 1.07, 1.12, 0.42, 0.56, WV_WOOD, 0.5, bev=0.0)
    for px_p, py_p in ((-1.84, -0.78), (-1.72, -0.62)):
        cyl(bm_walls, (px_p, py_p, 1.16), 0.07, 0.08, WV_PEACH, segs=6)
    cyl(bm_walls, (-1.62, -1.96, 1.15), 0.055, 0.16, WV_CREAM, segs=6)

    # 5. Iconic Arched Chrome-Ribbed Vintage Wurlitzer Surf Jukebox (isolated bm_juke_glow!).
    jx, jy = -1.45, 4.45
    box_uv(bm_walls, jx, jy, floor_z, 1.36, 0.76, 1.04, WV_WOOD, 0.55, bev=0.0)
    arch_ring_x(bm_walls, jx - 0.38, jx + 0.38, jy, 0.0, 0.52, 1.34, WV_WOOD, segs=10)
    arch_ring_x(bm_trim, jx + 0.35, jx + 0.46, jy, 0.42, 0.56, 1.34, TV_HVAC, segs=10)
    for rib_y in (jy - 0.46, jy, jy + 0.46):
        box_uv(bm_trim, jx + 0.41, rib_y, 0.14, 1.34, 0.08, 0.07, TV_HVAC, 0.5, bev=0.0)
    for sl_z in (0.30, 0.44, 0.58, 0.72, 0.86):
        box_uv(bm_trim, jx + 0.41, jy, sl_z, sl_z + 0.032, 0.05, 0.78, TV_BRASS, 0.5, bev=0.0)
    for btn_i in range(5):
        box_uv(bm_trim, jx + 0.43, jy - 0.28 + btn_i * 0.14, 0.94, 0.99, 0.04, 0.08, TV_TEAL if btn_i % 2 == 0 else TV_BRASS, 0.5, bev=0.0)
    # Bubble-tube side pilasters + glowing arch window STRICTLY in bm_juke_glow!
    for bt_y in (jy - 0.44, jy + 0.44):
        closed_glow_box(bm_juke_glow, jx + 0.44, bt_y, 0.24, 1.34, 0.05, 0.06, 0.56, 0.94)
    closed_glow_box(bm_juke_glow, jx + 0.41, jy, 1.02, 1.62, 0.05, 0.74, 0.54, 0.96)
    closed_glow_box(bm_juke_glow, jx + 0.41, jy, 0.26, 0.88, 0.03, 0.70, 0.56, 0.94)

    # 6. Three real hanging brass conical pendant lamps (south pendant shifted forward to clear 'ESPRESSO'!).
    for py, px in ((-2.50, -0.82), (0.0, -0.55), (2.50, -0.55)):
        cyl(bm_trim, (px, py, (2.42 + ceil_z) * 0.5), 0.018, ceil_z - 2.42, TV_BRASS, segs=5)
        res = bmesh.ops.create_cone(
            bm_trim, cap_ends=True, cap_tris=False, segments=8, radius1=0.26, radius2=0.08, depth=0.22,
            matrix=Matrix.Translation((px, py, 2.34)),
        )
        uv_t = bm_trim.loops.layers.uv.verify()
        for f in {f for v in res["verts"] for f in v.link_faces}:
            f.smooth = True
            for lp in f.loops:
                lp[uv_t].uv = (0.5, (TV_BRASS[0] + TV_BRASS[1]) * 0.5)
        closed_glow_box(bm_glow, px, py, 2.12, 2.26, 0.18, 0.18, 0.14, 0.36, 0.12, 0.38)

    # 6b. Wainscoting/baseboard trim, ceiling walnut beams, raised 'ESPRESSO' board, 3 distinct posters & stools.
    box_uv(bm_walls, -4.20, 0.0, floor_z, 0.18, 0.06, 10.90, WV_WOOD, 0.5, bev=0.0)
    box_uv(bm_walls, -4.20, 0.0, 1.02, 1.10, 0.06, 10.90, WV_WOOD, 0.5, bev=0.0)
    for sy_w in (-5.42, 5.42):
        box_uv(bm_walls, -0.52, sy_w, floor_z, 0.18, 7.36, 0.06, WV_WOOD, 0.5, bev=0.0)
        box_uv(bm_walls, -0.52, sy_w, 1.02, 1.10, 7.36, 0.06, WV_WOOD, 0.5, bev=0.0)
    for bx in (-2.6, -0.5, 1.6):
        box_uv(bm_walls, bx, 0.0, ceil_z - 0.16, ceil_z, 0.22, 10.90, WV_WOOD, 0.45, bev=0.0)
    # Framed Menu Chalkboard raised to z=2.18..2.98 for crystal-clear doorway & counter sightline.
    box_uv(bm_walls, -4.16, -2.20, 2.14, 3.02, 0.06, 3.00, WV_WOOD, 0.5, bev=0.0)
    closed_glow_box(bm_glow, -4.11, -2.20, 2.20, 2.96, 0.03, 2.84, 0.53, 0.97, 0.53, 0.97)
    # 3 distinct framed retro surf posters (sub-U bands inside TL atlas quadrant!).
    posters = (
        (-4.16, 1.65, 0.06, 1.10, 0.015, 0.155),
        (-4.16, 3.35, 0.06, 1.10, 0.175, 0.318),
        (-1.45, 5.38, 1.15, 0.06, 0.338, 0.482),
    )
    for px_p, py_p, sx_p, sy_p, u0, u1 in posters:
        box_uv(bm_walls, px_p, py_p, 1.38, 2.48, sx_p, sy_p, WV_PEACH, 0.5, bev=0.0)
        closed_glow_box(bm_glow, px_p + (0.04 if sx_p < 0.2 else 0.0), py_p - (0.04 if sy_p < 0.2 else 0.0),
                        1.46, 2.40, 0.02 if sx_p < 0.2 else 0.96, 0.92 if sx_p < 0.2 else 0.02, u0, u1, 0.53, 0.97)
    for sy_st in (-3.10, -2.15, -1.20):
        cyl(bm_trim, (-1.04, sy_st, 0.36), 0.03, 0.70, TV_BRASS, segs=5)
        cyl(bm_trim, (-1.04, sy_st, 0.02), 0.18, 0.03, TV_BRASS, segs=6)
        cyl(bm_walls, (-1.04, sy_st, 0.72), 0.19, 0.05, WV_WOOD, segs=8)

    # 7. Tapered striped wall-mounted surfboards with fins.
    _add_shaped_surfboard(bm_walls, bm_trim, box_uv, -3.55, -4.85, 0.18, 2.18, WV_PEACH, yaw=0.25, lean_x=-0.10)
    _add_shaped_surfboard(bm_walls, bm_trim, box_uv, -2.75, -5.05, 0.22, 2.08, WV_CREAM, yaw=0.10, lean_x=-0.08)
    _add_shaped_surfboard(bm_walls, bm_trim, box_uv, -2.65, 5.15, 0.80, 2.65, WV_PEACH, yaw=1.45, lean_x=0.06)

    # 8. Outdoor Cafe Terrace (center doorway [-1.8..+1.8] open; curved brass hoop cafe chairs!).
    for ty in (-3.25, 3.25):
        tx = x_front + 0.92
        cyl(bm_trim, (tx, ty, 0.37), 0.032, 0.72, TV_BRASS, segs=6)
        cyl(bm_trim, (tx, ty, 0.025), 0.24, 0.04, TV_BRASS, segs=8)
        cyl(bm_walls, (tx, ty, 0.74), 0.38, 0.04, WV_CREAM, segs=10)
        for cup_y in (-0.12, 0.12):
            cyl(bm_walls, (tx + 0.06, ty + cup_y, 0.79), 0.038, 0.075, WV_CREAM, segs=5)
        for cy_off in (-0.54, 0.54):
            cx_ch, cy_ch = tx + 0.08, ty + cy_off
            cyl(bm_walls, (cx_ch, cy_ch, 0.44), 0.20, 0.04, WV_WOOD, segs=8)
            # 4 splayed brass legs + curved 3-segment semicircular woven/brass backrest hoop!
            for lx_s, ly_s in ((-0.12, -0.11), (-0.12, 0.11), (0.12, -0.11), (0.12, 0.11)):
                box_uv(bm_trim, cx_ch + lx_s, cy_ch + ly_s, 0.01, 0.44, 0.03, 0.03, TV_BRASS, 0.5, bev=0.0)
            for s_idx in range(3):
                a0 = -0.95 + s_idx * 0.63
                a1 = a0 + 0.63
                p0 = (cx_ch + math.cos(a0) * 0.19, cy_ch + math.sin(a0) * 0.19, 0.76)
                p1 = (cx_ch + math.cos(a1) * 0.19, cy_ch + math.sin(a1) * 0.19, 0.76)
                mid = ((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5, 0.76)
                box_uv(bm_walls, mid[0], mid[1], 0.66, 0.80, 0.045, 0.13, WV_WOOD, 0.5, bev=0.0)
                box_uv(bm_trim, p0[0], p0[1], 0.44, 0.80, 0.025, 0.025, TV_BRASS, 0.5, bev=0.0)
            box_uv(bm_trim, cx_ch + math.cos(0.94) * 0.19, cy_ch + math.sin(0.94) * 0.19, 0.44, 0.80, 0.025, 0.025, TV_BRASS, 0.5, bev=0.0)
    # Terracotta entrance pots with rolled rim lip, soil disc & 10 slender 2-segment arching agave fronds.
    for py_pot in (-1.52, 1.52):
        px_pot = x_front + 0.46
        res = bmesh.ops.create_cone(
            bm_walls, cap_ends=True, cap_tris=False, segments=10, radius1=0.16, radius2=0.22, depth=0.38,
            matrix=Matrix.Translation((px_pot, py_pot, 0.20)),
        )
        uv_w = bm_walls.loops.layers.uv.verify()
        for f in {f for v in res["verts"] for f in v.link_faces}:
            f.smooth = True
            for lp in f.loops:
                lp[uv_w].uv = (0.5, (WV_PEACH[0] + WV_PEACH[1]) * 0.5)
        cyl(bm_walls, (px_pot, py_pot, 0.39), 0.245, 0.055, WV_PEACH, segs=10)
        cyl(bm_walls, (px_pot, py_pot, 0.40), 0.195, 0.02, WV_WOOD, segs=8)
        uv_t = bm_trim.loops.layers.uv.verify()
        for ai in range(10):
            ang = ai * (2.0 * math.pi / 10.0) + (0.22 if ai % 2 else 0.0)
            tilt0 = 0.28 + (ai % 3) * 0.19
            l0, l1 = 0.26 + (ai % 2) * 0.06, 0.24 + (ai % 2) * 0.05
            base = Vector((px_pot, py_pot, 0.40))
            rot0 = Matrix.Rotation(ang, 4, "Z") @ Matrix.Rotation(tilt0, 4, "Y")
            mid = base + (rot0 @ Vector((0.0, 0.0, l0)))
            rot1 = Matrix.Rotation(ang, 4, "Z") @ Matrix.Rotation(tilt0 + 0.46, 4, "Y")
            xf0 = Matrix.Translation(base) @ rot0 @ Matrix.Translation((0.0, 0.0, l0 * 0.5)) @ Matrix.Diagonal((0.32, 1.0, 1.0, 1.0))
            xf1 = Matrix.Translation(mid) @ rot1 @ Matrix.Translation((0.0, 0.0, l1 * 0.5)) @ Matrix.Diagonal((0.28, 1.0, 1.0, 1.0))
            for xf, r1, r2, dp in ((xf0, 0.048, 0.036, l0), (xf1, 0.036, 0.006, l1)):
                rv = bmesh.ops.create_cone(bm_trim, cap_ends=True, cap_tris=False, segments=4, radius1=r1, radius2=r2, depth=dp, matrix=xf)
                for f in {f for v in rv["verts"] for f in v.link_faces}:
                    f.smooth = True
                    for lp in f.loops:
                        lp[uv_t].uv = (0.5, (TV_TEAL[0] + TV_TEAL[1]) * 0.5)
