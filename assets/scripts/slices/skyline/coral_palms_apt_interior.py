"""Walk-in Art Deco lobby interior for coral_palms_apt.glb (0 extra draws)."""

from __future__ import annotations

import math
import bmesh
from mathutils import Matrix

from slices.skyline.coral_palms_apt_materials import (
    TV_BRASS, TV_FERN, TV_GLASS, TV_INTERCOM, TV_SAGE, TV_STEEL,
    WV_CREAM, WV_MARBLE, WV_PLINTH, WV_SEAFOAM,
)


def _uv_quad(uv, face, u0: float, u1: float, v0: float, v1: float) -> None:
    for lp, pt in zip(face.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
        lp[uv].uv = pt


def build_tiled_marble_floor(
    bm_walls: bmesh.types.BMesh, x0: float, x1: float, y0: float, y1: float, z: float,
    nx: int = 4, ny: int = 6,
) -> None:
    """Subdivided 4x6 grid so Art Deco diamond marble & brass inlays tile crisply with zero stretching."""
    uv = bm_walls.loops.layers.uv.verify()
    v0, v1 = WV_MARBLE[0] + 0.015, WV_MARBLE[1] - 0.015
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


def _glow_sphere(bm: bmesh.types.BMesh, center: tuple[float, float, float], r: float,
                 u0: float = 0.06, u1: float = 0.42, v0: float = 0.06, v1: float = 0.42) -> None:
    uv = bm.loops.layers.uv.verify()
    res = bmesh.ops.create_uvsphere(bm, u_segments=6, v_segments=4, radius=r, matrix=Matrix.Translation(center))
    cx, cy, cz = center
    for f in {f for v in res["verts"] for f in v.link_faces}:
        f.smooth = True
        for lp in f.loops:
            co = lp.vert.co
            su = 0.5 + ((co.y - cy) / max(1e-4, r * 2.2))
            sv = 0.5 + ((co.z - cz) / max(1e-4, r * 2.2))
            lp[uv].uv = (u0 + max(0.0, min(1.0, su)) * (u1 - u0), v0 + max(0.0, min(1.0, sv)) * (v1 - v0))


def add_fern_rosette(bm_trim: bmesh.types.BMesh, cx: float, cy: float, z_soil: float,
                     count: int = 8, scale: float = 1.0, phase: float = 0.15) -> None:
    """Sculpted cascading 4-segment coastal fern fronds arching over planter rims (zero origami wedges!)."""
    uv = bm_trim.loops.layers.uv.verify()
    v0, v1 = TV_FERN[0] + 0.01, TV_FERN[1] - 0.01
    # (r_frac, h_frac, half_width) smooth drooping arch profile.
    prof = ((0.0, 0.0, 0.032), (0.28, 0.28, 0.072), (0.58, 0.36, 0.076), (0.84, 0.24, 0.048), (1.06, 0.02, 0.0))
    for i in range(count):
        ang = (i / float(count)) * math.tau + phase
        ca, sa = math.cos(ang), math.sin(ang)
        px, py = -sa, ca
        tier = 0.78 if (i % 2 == 0) else 1.18
        reach = (0.52 + (i % 3) * 0.08) * scale * tier
        lift = (1.05 if i % 2 == 0 else 0.74) * scale
        rings = []
        for si, (rf, hf, wf) in enumerate(prof):
            rr = rf * reach
            zz = z_soil + hf * lift
            if si == len(prof) - 1:
                rings.append((bm_trim.verts.new((cx + ca * rr, cy + sa * rr, zz)),))
            else:
                ww = wf * scale
                rings.append((
                    bm_trim.verts.new((cx + ca * rr - px * ww, cy + sa * rr - py * ww, zz)),
                    bm_trim.verts.new((cx + ca * rr + px * ww, cy + sa * rr + py * ww, zz)),
                ))
        for si in range(len(rings) - 1):
            a = rings[si]
            b = rings[si + 1]
            if len(b) == 2:
                f = bm_trim.faces.new((a[0], a[1], b[1], b[0]))
                f.smooth = True
                _uv_quad(uv, f, 0.2, 0.65, v0, v1)
            else:
                f = bm_trim.faces.new((a[0], a[1], b[0]))
                f.smooth = True
                for lp in f.loops:
                    lp[uv].uv = (0.42, (v0 + v1) * 0.5)


def _potted_fern(bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, box_uv, cyl,
                 cx: float, cy: float, z0: float) -> None:
    cyl(bm_walls, (cx, cy, z0 + 0.24), 0.22, 0.48, WV_CREAM, segs=6)
    cyl(bm_walls, (cx, cy, z0 + 0.49), 0.25, 0.05, WV_CREAM, segs=6)
    cyl(bm_walls, (cx, cy, z0 + 0.46), 0.21, 0.03, WV_PLINTH, segs=6)
    add_fern_rosette(bm_trim, cx, cy, z0 + 0.47, count=8, scale=1.05, phase=0.15)


def _intercom_panel(bm_trim: bmesh.types.BMesh, box_uv, x: float, y: float, z0: float, z1: float) -> None:
    """Bolder satin-brass buzzer intercom directory mapped cleanly to left half [0.02..0.46] of TV_INTERCOM."""
    box_uv(bm_trim, x, y, z0, z1, 0.075, 0.42, TV_BRASS, 0.5, bev=0.006)
    uv = bm_trim.loops.layers.uv.verify()
    xf = Matrix.Translation((x - 0.04, y, (z0 + z1) * 0.5)) @ Matrix.Diagonal((0.022, 0.36, z1 - z0 - 0.06, 1.0))
    res = bmesh.ops.create_cube(bm_trim, size=1.0, matrix=xf)
    v0, v1 = TV_INTERCOM[0] + 0.01, TV_INTERCOM[1] - 0.01
    for f in {f for v in res["verts"] for f in v.link_faces}:
        for lp in f.loops:
            co = lp.vert.co
            uu = 0.02 + max(0.0, min(1.0, (co.y - (y - 0.18)) / 0.36)) * 0.44
            vv = max(0.0, min(1.0, (co.z - (z0 + 0.03)) / max(1e-4, z1 - z0 - 0.06)))
            lp[uv].uv = (uu, v0 + vv * (v1 - v0))


def _mailbox_bank(bm_trim: bmesh.types.BMesh, box_uv, cx: float, cy: float, z0: float) -> None:
    """Crisp flush 4x3 brass mailbox bank mapped to right half [0.53..0.98] of TV_INTERCOM (ready state)."""
    w_tot, h_tot = 1.48, 0.78
    box_uv(bm_trim, cx, cy, z0, z0 + h_tot, w_tot + 0.14, 0.18, TV_BRASS, 0.5, bev=0.008)
    box_uv(bm_trim, cx, cy - 0.065, z0 + 0.04, z0 + h_tot - 0.04, w_tot, 0.04, TV_STEEL, 0.5)
    uv = bm_trim.loops.layers.uv.verify()
    xf = Matrix.Translation((cx, cy - 0.095, z0 + h_tot * 0.5)) @ Matrix.Diagonal((w_tot, 0.018, h_tot - 0.06, 1.0))
    res = bmesh.ops.create_cube(bm_trim, size=1.0, matrix=xf)
    v0, v1 = TV_INTERCOM[0] + 0.01, TV_INTERCOM[1] - 0.01
    for f in {f for v in res["verts"] for f in v.link_faces}:
        for lp in f.loops:
            co = lp.vert.co
            uu = 0.53 + max(0.0, min(1.0, (co.x - (cx - w_tot * 0.5)) / w_tot)) * 0.45
            vv = max(0.0, min(1.0, (co.z - (z0 + 0.03)) / (h_tot - 0.06)))
            lp[uv].uv = (uu, v0 + vv * (v1 - v0))


def _elevator_doors(bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, box_uv, cyl, x_back: float, floor_z: float) -> None:
    """Detailed Art Deco elevator surround, chevron-barred satin brass doors & semicircular floor dial."""
    xf_x = x_back + 0.34
    box_uv(bm_walls, xf_x, 0.0, floor_z, 2.58, 0.10, 2.38, WV_SEAFOAM, 0.4)
    # Dark-bronze perimeter jamb frame & vertical center reveal seam.
    box_uv(bm_trim, xf_x + 0.05, -1.04, floor_z, 2.46, 0.10, 0.10, TV_STEEL, 0.5)
    box_uv(bm_trim, xf_x + 0.05, 1.04, floor_z, 2.46, 0.10, 0.10, TV_STEEL, 0.5)
    box_uv(bm_trim, xf_x + 0.05, 0.0, 2.42, 2.54, 0.12, 2.18, TV_STEEL, 0.5)
    box_uv(bm_trim, xf_x + 0.065, 0.0, floor_z, 2.42, 0.04, 0.05, TV_STEEL, 0.5)
    for dy in (-0.50, 0.50):
        box_uv(bm_trim, xf_x + 0.045, dy, floor_z + 0.02, 2.40, 0.05, 0.94, TV_BRASS, 0.5)
        for hz in (0.62, 1.24, 1.86):
            box_uv(bm_trim, xf_x + 0.075, dy, hz, hz + 0.045, 0.028, 0.84, TV_STEEL, 0.5)
        box_uv(bm_trim, xf_x + 0.075, dy, 0.08, 2.34, 0.024, 0.04, TV_STEEL, 0.5)
    # Semicircular brushed-brass Art Deco floor-indicator dial above header.
    rot_y = Matrix.Rotation(math.pi * 0.5, 4, "Y")
    cyl(bm_trim, (xf_x + 0.08, 0.0, 2.74), 0.24, 0.05, TV_BRASS, segs=10, rot=rot_y)
    cyl(bm_trim, (xf_x + 0.108, 0.0, 2.74), 0.17, 0.02, TV_STEEL, segs=10, rot=rot_y)
    box_uv(bm_trim, xf_x + 0.122, 0.06, 2.73, 2.89, 0.018, 0.024, TV_BRASS, 0.5)


def _lobby_furniture(bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, bm_glow: bmesh.types.BMesh,
                     box_uv, cyl, floor_z: float, hy: float) -> None:
    """Art Deco sage-upholstered sofa, round marble side table, concierge console + lamp & wall art panels."""
    # Upholstered lobby sofa (south wall) with beveled sage cushions.
    bx, by = 0.85, -hy + 0.92
    box_uv(bm_trim, bx, by, floor_z + 0.34, floor_z + 0.52, 1.92, 0.68, TV_SAGE, 0.5, bev=0.03)
    box_uv(bm_trim, bx, by - 0.26, floor_z + 0.52, floor_z + 0.92, 1.92, 0.18, TV_SAGE, 0.5)
    for sx in (-0.94, 0.94):
        box_uv(bm_trim, bx + sx, by, floor_z + 0.32, floor_z + 0.66, 0.12, 0.68, TV_BRASS, 0.5)
        for sy in (-0.24, 0.24):
            cyl(bm_trim, (bx + sx * 0.88, by + sy, floor_z + 0.17), 0.032, 0.34, TV_BRASS, segs=5)
    # Round marble side table.
    cyl(bm_walls, (2.18, by, floor_z + 0.54), 0.30, 0.04, WV_MARBLE, segs=6)
    cyl(bm_trim, (2.18, by, floor_z + 0.27), 0.045, 0.52, TV_BRASS, segs=6)
    cyl(bm_trim, (2.18, by, floor_z + 0.02), 0.20, 0.04, TV_BRASS, segs=6)
    # Compact concierge/mail console table on south-west side + glowing frosted lamp (0 extra draws).
    cx, cy = -2.20, -3.35
    box_uv(bm_walls, cx, cy, floor_z + 0.82, floor_z + 0.88, 1.38, 0.46, WV_MARBLE, 0.5)
    box_uv(bm_trim, cx, cy, floor_z + 0.68, floor_z + 0.82, 1.28, 0.40, TV_SAGE, 0.5)
    for lx in (-0.56, 0.56):
        for ly in (-0.16, 0.16):
            cyl(bm_trim, (cx + lx, cy + ly, floor_z + 0.34), 0.026, 0.68, TV_BRASS, segs=5)
    cyl(bm_trim, (cx + 0.34, cy, floor_z + 0.96), 0.045, 0.16, TV_BRASS, segs=6)
    _glow_sphere(bm_glow, (cx + 0.34, cy, floor_z + 1.12), 0.11, u0=0.56, u1=0.92, v0=0.06, v1=0.42)
    # Framed Art Deco coastal sunburst poster panels on upper cream lobby walls (TV_GLASS right half [0.52..1.0]).
    uv_art = bm_trim.loops.layers.uv.verify()
    av0, av1 = TV_GLASS[0] + 0.01, TV_GLASS[1] - 0.01
    for sy_w, sgn in ((-hy + 0.29, 1.0), (hy - 0.29, -1.0)):
        box_uv(bm_trim, -1.10, sy_w + sgn * 0.03, 1.48, 2.52, 1.46, 0.05, TV_BRASS, 0.5)
        xf_p = Matrix.Translation((-1.10, sy_w + sgn * 0.055, 2.00)) @ Matrix.Diagonal((1.30, 0.02, 0.90, 1.0))
        res_p = bmesh.ops.create_cube(bm_trim, size=1.0, matrix=xf_p)
        for f in {f for v in res_p["verts"] for f in v.link_faces}:
            for lp in f.loops:
                co = lp.vert.co
                uu = 0.54 + max(0.0, min(1.0, (co.x - (-1.75)) / 1.30)) * 0.42
                vv = max(0.0, min(1.0, (co.z - 1.55) / 0.90))
                lp[uv_art].uv = (uu, av0 + vv * (av1 - av0))


def build_lobby_interior(
    bm_walls: bmesh.types.BMesh, bm_trim: bmesh.types.BMesh, bm_glow: bmesh.types.BMesh,
    box_uv, cyl, floor_z: float, ceil_z: float, x_front: float, x_back: float, hy: float,
) -> None:
    """Art Deco vestibule: wainscoting, pilasters, coffered ceiling, mounted pendants, intercom, mailboxes & sofa."""
    for sy in (-hy + 0.28, hy - 0.28):
        box_uv(bm_trim, (x_back + x_front) * 0.5, sy, floor_z, floor_z + 1.12, (x_front - x_back) - 0.50, 0.08, TV_SAGE, 0.45)
        box_uv(bm_trim, (x_back + x_front) * 0.5, sy + (0.04 if sy < 0 else -0.04), floor_z + 1.12, floor_z + 1.19, (x_front - x_back) - 0.46, 0.12, TV_SAGE, 0.45)
    box_uv(bm_trim, x_back + 0.28, 0.0, floor_z, floor_z + 1.12, 0.08, hy * 2.0 - 0.50, TV_SAGE, 0.45)
    box_uv(bm_trim, x_back + 0.31, 0.0, floor_z + 1.12, floor_z + 1.19, 0.12, hy * 2.0 - 0.46, TV_SAGE, 0.45)

    for px in (-2.4, 0.2, 2.8):
        for sy in (-hy + 0.32, hy - 0.32):
            box_uv(bm_walls, px, sy, floor_z + 1.19, ceil_z, 0.28, 0.14, WV_CREAM, 0.4)
        # Cream & sage ceiling coffer beam + warm backlit cove glow strip (0 extra lights/draws).
        box_uv(bm_walls, px, 0.0, ceil_z - 0.14, ceil_z, 0.32, hy * 2.0 - 0.50, WV_CREAM, 0.35)
        box_uv(bm_trim, px, 0.0, ceil_z - 0.16, ceil_z - 0.13, 0.22, hy * 2.0 - 0.50, TV_SAGE, 0.45)
        cove_res = bmesh.ops.create_cube(
            bm_glow, size=1.0,
            matrix=Matrix.Translation((px + 0.17, 0.0, ceil_z - 0.08)) @ Matrix.Diagonal((0.03, hy * 2.0 - 1.20, 0.05, 1.0)),
        )
        uv_cg = bm_glow.loops.layers.uv.verify()
        for f in {f for v in cove_res["verts"] for f in v.link_faces}:
            _uv_quad(uv_cg, f, 0.56, 0.92, 0.06, 0.42)

    _elevator_doors(bm_walls, bm_trim, box_uv, cyl, x_back, floor_z)
    # Warm frosted elevator transom glow bar + flanking backlit alabaster light columns (0 extra lights/draws).
    tr_res = bmesh.ops.create_cube(
        bm_glow, size=1.0,
        matrix=Matrix.Translation((x_back + 0.41, 0.0, 2.48)) @ Matrix.Diagonal((0.03, 1.98, 0.12, 1.0)),
    )
    uv_tr = bm_glow.loops.layers.uv.verify()
    for f in {f for v in tr_res["verts"] for f in v.link_faces}:
        _uv_quad(uv_tr, f, 0.56, 0.92, 0.06, 0.42)
    for ay in (-1.48, 1.48):
        col_res = bmesh.ops.create_cube(
            bm_glow, size=1.0,
            matrix=Matrix.Translation((x_back + 0.39, ay, 1.84)) @ Matrix.Diagonal((0.05, 0.22, 1.24, 1.0)),
        )
        for f in {f for v in col_res["verts"] for f in v.link_faces}:
            _uv_quad(uv_tr, f, 0.56, 0.92, 0.06, 0.42)
    # Concentric 14-sided circular Art Deco brass terrazzo medallion inside seafoam floor runner (zero clipping).
    box_uv(bm_trim, 0.25, 0.0, floor_z + 0.002, floor_z + 0.007, 4.40, 2.10, TV_BRASS, 0.5)
    box_uv(bm_trim, 0.25, 0.0, floor_z + 0.004, floor_z + 0.009, 4.16, 1.86, TV_SAGE, 0.5)
    cyl(bm_trim, (0.25, 0.0, floor_z + 0.008), 0.78, 0.006, TV_BRASS, segs=14)
    cyl(bm_trim, (0.25, 0.0, floor_z + 0.010), 0.68, 0.006, TV_SAGE, segs=14)
    cyl(bm_trim, (0.25, 0.0, floor_z + 0.011), 0.52, 0.006, TV_BRASS, segs=14)
    cyl(bm_walls, (0.25, 0.0, floor_z + 0.012), 0.44, 0.006, WV_MARBLE, segs=14)
    _intercom_panel(bm_trim, box_uv, x_front - 0.29, -1.20, 1.08, 1.74)
    _mailbox_bank(bm_trim, box_uv, 1.10, hy - 0.36, 1.02)
    _lobby_furniture(bm_walls, bm_trim, bm_glow, box_uv, cyl, floor_z, hy)
    _potted_fern(bm_walls, bm_trim, box_uv, cyl, 2.85, -hy + 0.95, floor_z)
    _potted_fern(bm_walls, bm_trim, box_uv, cyl, -2.55, hy - 0.95, floor_z)

    # Wall sconces with stepped brass backplates + lifted ceiling-mounted pendant globes (zero floating spheres!).
    for sy_s, sgn in ((-hy + 0.42, 1.0), (hy - 0.42, -1.0)):
        for sx in (-1.2, 2.0):
            box_uv(bm_trim, sx, sy_s, 1.96, 2.28, 0.16, 0.05, TV_BRASS, 0.5)
            box_uv(bm_trim, sx, sy_s + sgn * 0.04, 2.02, 2.22, 0.10, 0.06, TV_BRASS, 0.5)
            _glow_sphere(bm_glow, (sx, sy_s + sgn * 0.14, 2.18), 0.13)
    for lx in (-0.8, 1.8):
        cyl(bm_trim, (lx, 0.0, ceil_z - 0.03), 0.22, 0.06, TV_BRASS, segs=8)
        cyl(bm_trim, (lx, 0.0, ceil_z - 0.09), 0.14, 0.06, TV_BRASS, segs=8)
        cyl(bm_trim, (lx, 0.0, ceil_z - 0.23), 0.042, 0.26, TV_BRASS, segs=6)
        cyl(bm_trim, (lx, 0.0, ceil_z - 0.36), 0.13, 0.06, TV_BRASS, segs=8)
        _glow_sphere(bm_glow, (lx, 0.0, ceil_z - 0.52), 0.21, u0=0.56, u1=0.92, v0=0.06, v1=0.42)
