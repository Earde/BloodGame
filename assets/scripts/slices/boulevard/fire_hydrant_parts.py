"""Reusable BMesh mechanical primitives for fire_hydrant.glb."""

from __future__ import annotations

import math

import bmesh
import mathutils

MAT_IDX_CRIMSON = 0
MAT_IDX_GUNMETAL = 1

def _add_lathe(
    bm: bmesh.types.BMesh,
    profile: list[tuple[float, float]],
    segs: int,
    mat_idx: int,
    *,
    rot_offset: float = 0.0,
    cap_bottom: bool = False,
    cap_top: bool = False,
    smooth: bool = True,
    radius_fn=None,
    xf: mathutils.Matrix | None = None,
) -> list[bmesh.types.BMFace]:
    """Revolve a ``(radius, z)`` profile around local Z and transform by ``xf``."""
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile:
        ring = []
        for s in range(segs):
            ang = rot_offset + (2.0 * math.pi * s) / float(segs)
            rr = radius_fn(r, z, ang) if radius_fn is not None else r
            co = mathutils.Vector((math.cos(ang) * rr, math.sin(ang) * rr, z))
            if xf is not None:
                co = xf @ co
            ring.append(bm.verts.new(co))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mat_idx
            f.smooth = smooth
            faces.append(f)

    if cap_bottom and profile[0][0] > 1e-5:
        f = bm.faces.new(list(reversed(rings[0])))
        f.material_index = mat_idx
        f.smooth = False
        faces.append(f)
    if cap_top and profile[-1][0] > 1e-5:
        f = bm.faces.new(rings[-1])
        f.material_index = mat_idx
        f.smooth = False
        faces.append(f)
    return faces



def _add_prism_beveled(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    sides: int,
    radius: float,
    height: float,
    bevel: float,
    mat_idx: int,
    *,
    rot_z: float = 0.0,
    xf: mathutils.Matrix | None = None,
    cap_bottom: bool = False,
) -> None:
    """Crisp beveled regular polygon fastener / operating nut (hex or pentagon)."""
    b = min(bevel, radius * 0.28, height * 0.42)
    z0 = center[2] - height * 0.5 if cap_bottom else center[2]
    z1 = z0 + height
    r_top = max(0.001, radius - b)
    base_xf = (xf if xf is not None else mathutils.Matrix.Identity(4)) @ mathutils.Matrix.Translation(
        (center[0], center[1], 0.0)
    )
    if bevel > 0.0 and cap_bottom:
        prof = [
            (r_top, z0),
            (radius, z0 + b),
            (radius, z1 - b),
            (r_top, z1),
        ]
    elif bevel > 0.0:
        prof = [
            (radius, z0),
            (radius, z1 - b),
            (r_top, z1),
        ]
    else:
        prof = [
            (radius, z0),
            (radius, z1),
        ]
    _add_lathe(
        bm,
        prof,
        segs=sides,
        mat_idx=mat_idx,
        rot_offset=rot_z,
        cap_bottom=cap_bottom,
        cap_top=True,
        smooth=False,
        xf=base_xf,
    )



def _add_torus_link(
    bm: bmesh.types.BMesh,
    center: mathutils.Vector,
    tangent: mathutils.Vector,
    normal: mathutils.Vector,
    major_a: float,
    major_b: float,
    tube_r: float,
    ring_segs: int,
    tube_segs: int,
    mat_idx: int,
) -> None:
    """Append a crisp closed oval steel chain link oriented along ``tangent`` / ``normal``."""
    t_dir = tangent.normalized()
    n_dir = normal.normalized()
    b_dir = t_dir.cross(n_dir).normalized()
    n_dir = b_dir.cross(t_dir).normalized()

    rings = []
    for i in range(ring_segs):
        theta = (2.0 * math.pi * i) / float(ring_segs)
        ct, st = math.cos(theta), math.sin(theta)
        spine = center + t_dir * (ct * major_a) + n_dir * (st * major_b)
        out_dir = (t_dir * (ct / max(1e-4, major_a)) + n_dir * (st / max(1e-4, major_b))).normalized()
        ring = []
        for j in range(tube_segs):
            phi = (2.0 * math.pi * j) / float(tube_segs)
            pos = spine + (out_dir * math.cos(phi) + b_dir * math.sin(phi)) * tube_r
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    for i in range(ring_segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % ring_segs]
        for j in range(tube_segs):
            jn = (j + 1) % tube_segs
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.material_index = mat_idx
            f.smooth = True



def _add_side_chain(
    bm: bmesh.types.BMesh,
    side_sign: float,
    cap_anchor: mathutils.Vector,
) -> None:
    """Add a slender gunmetal barrel lug, swivel ring, and 5-link interlocking catenary chain."""
    # Barrel collar lug mounted cleanly beneath the side nozzle neck (gravity hang).
    lug_pos = mathutils.Vector((side_sign * 0.106, 0.030, 0.422))
    _add_prism_beveled(
        bm,
        (lug_pos.x, lug_pos.y, lug_pos.z),
        sides=6,
        radius=0.011,
        height=0.014,
        bevel=0.0,
        mat_idx=MAT_IDX_GUNMETAL,
        cap_bottom=False,
    )
    lug_ring_pt = lug_pos + mathutils.Vector((side_sign * 0.010, 0.003, -0.002))

    # Swivel eye ring hugging the bottom edge of the hose cap nut.
    swivel_pt = cap_anchor + mathutils.Vector((-side_sign * 0.003, 0.004, -0.024))
    _add_torus_link(
        bm,
        center=cap_anchor + mathutils.Vector((-side_sign * 0.004, 0.0, -0.015)),
        tangent=mathutils.Vector((0.0, 1.0, 0.0)),
        normal=mathutils.Vector((0.0, 0.0, 1.0)),
        major_a=0.013,
        major_b=0.013,
        tube_r=0.0038,
        ring_segs=5,
        tube_segs=3,
        mat_idx=MAT_IDX_GUNMETAL,
    )

    # 5 tight interlocking oval steel chain links draping naturally under gravity.
    n_links = 5
    sag = 0.072
    for i in range(n_links):
        t = (i + 0.5) / float(n_links)
        p = swivel_pt.lerp(lug_ring_pt, t)
        p.z -= sag * 4.0 * t * (1.0 - t)
        p.y += 0.005 * math.sin(math.pi * t)
        p.x += side_sign * 0.006 * math.sin(math.pi * t)
        # Tangent along catenary parabola.
        dp = lug_ring_pt - swivel_pt
        dp.z -= sag * 4.0 * (1.0 - 2.0 * t)
        tan = dp.normalized()
        ref = mathutils.Vector((0.0, 1.0, 0.0)) if (i % 2 == 0) else mathutils.Vector((side_sign * 0.6, 0.0, 0.8))
        if abs(tan.dot(ref.normalized())) > 0.9:
            ref = mathutils.Vector((1.0, 0.0, 0.0))
        normal = (ref - tan * ref.dot(tan)).normalized()
        _add_torus_link(
            bm,
            center=p,
            tangent=tan,
            normal=normal,
            major_a=0.0165,
            major_b=0.0085,
            tube_r=0.0034,
            ring_segs=5,
            tube_segs=3,
            mat_idx=MAT_IDX_GUNMETAL,
        )


