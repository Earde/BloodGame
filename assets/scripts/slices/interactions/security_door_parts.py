"""Hardware & bmesh detail helpers for Vice Coast security door (same-slice companion)."""

from __future__ import annotations

import math
import bmesh
import mathutils

from lib.blender_utils import paint_obj

DOOR_W = 1.36
DOOR_H = 2.22
DOOR_T = 0.080
HALF_T = DOOR_T * 0.5
HINGE_ZS = (0.34, 1.11, 1.88)

MAT_IDX_STEEL = 0
MAT_IDX_GUNMETAL = 1
MAT_IDX_BRASS = 2


def make_bmesh_beveled_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    bevel_width: float = 0.005,
    segments: int = 1,
    mat_idx: int = 0,
    rot: mathutils.Matrix | None = None,
) -> list[bmesh.types.BMFace]:
    """O(1) Blender 5.3-safe beveled box append (avoids stale BMVert refs after bevel)."""
    tmp = bmesh.new()
    xf = mathutils.Matrix.Translation(center)
    if rot is not None:
        xf = xf @ rot
    xf = xf @ mathutils.Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    bmesh.ops.create_cube(tmp, size=1.0, matrix=xf)
    if bevel_width > 0.0:
        bmesh.ops.bevel(
            tmp,
            geom=list(tmp.edges),
            offset=min(bevel_width, min(size) * 0.45),
            segments=max(1, segments),
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
    vmap = {v: bm.verts.new(v.co) for v in tmp.verts}
    faces = [bm.faces.new([vmap[v] for v in f.verts]) for f in tmp.faces]
    tmp.free()
    paint_obj(faces, mat_idx=mat_idx, smooth=True)
    return faces


def add_cylinder(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    depth: float,
    segments: int = 16,
    mat_idx: int = MAT_IDX_GUNMETAL,
    rot: mathutils.Matrix | None = None,
    cap_ends: bool = True,
) -> list[bmesh.types.BMFace]:
    xf = mathutils.Matrix.Translation(center)
    if rot is not None:
        xf = xf @ rot
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=depth,
        matrix=xf,
    )
    vset = set(res["verts"])
    faces = [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)]
    paint_obj(faces, mat_idx=mat_idx, smooth=True)
    return faces


def add_bolt(
    bm: bmesh.types.BMesh,
    x: float,
    y: float,
    z: float,
    face_sign: float,
    radius: float = 0.0085,
    depth: float = 0.008,
    mat_idx: int = MAT_IDX_GUNMETAL,
) -> None:
    rot = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    add_cylinder(
        bm,
        (x, y + face_sign * (depth * 0.5), z),
        radius=radius,
        depth=depth,
        segments=6,
        mat_idx=mat_idx,
        rot=rot,
    )


def sweep_tube(
    bm: bmesh.types.BMesh,
    points: list[mathutils.Vector],
    radius: float,
    radial_segs: int = 12,
    mat_idx: int = MAT_IDX_GUNMETAL,
    cap_ends: bool = True,
) -> list[bmesh.types.BMFace]:
    rings: list[list[bmesh.types.BMVert]] = []
    n_pts = len(points)
    prev_n: mathutils.Vector | None = None

    for i, p in enumerate(points):
        if i == 0:
            tangent = (points[1] - p).normalized()
        elif i == n_pts - 1:
            tangent = (p - points[i - 1]).normalized()
        else:
            tangent = (points[i + 1] - points[i - 1]).normalized()

        if prev_n is None:
            ref = mathutils.Vector((0.0, 1.0, 0.0) if abs(tangent.y) < 0.85 else (1.0, 0.0, 0.0))
            normal = ref.cross(tangent).normalized()
        else:
            normal = prev_n - tangent * prev_n.dot(tangent)
            if normal.length < 1e-5:
                ref = mathutils.Vector((0.0, 1.0, 0.0) if abs(tangent.y) < 0.85 else (1.0, 0.0, 0.0))
                normal = ref.cross(tangent).normalized()
            else:
                normal.normalize()
        binormal = tangent.cross(normal).normalized()
        prev_n = normal

        ring: list[bmesh.types.BMVert] = []
        for s in range(radial_segs):
            ang = 2.0 * math.pi * s / float(radial_segs)
            offset = (normal * math.cos(ang) + binormal * math.sin(ang)) * radius
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(radial_segs):
            sn = (s + 1) % radial_segs
            faces.append(bm.faces.new((r0[s], r0[sn], r1[sn], r1[s])))
    if cap_ends and rings:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
        faces.append(bm.faces.new(rings[-1]))

    paint_obj(faces, mat_idx=mat_idx, smooth=True)
    return faces


def add_louver_vent(bm: bmesh.types.BMesh, face_sign: float) -> None:
    """Bolted steel louver vent near bottom of door bay (x in [0.22, 1.14], z in [0.24, 0.66])."""
    cx, cz, vw, vh, frame_t = 0.68, 0.45, 0.92, 0.42, 0.028
    base_y = face_sign * 0.028
    proud_y = face_sign * 0.050

    make_bmesh_beveled_box(
        bm, (cx, base_y + face_sign * 0.003, cz), (vw - 0.02, 0.010, vh - 0.02),
        bevel_width=0.002, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )
    frame_depth = 0.024
    fc_y = base_y + face_sign * (frame_depth * 0.5 - 0.002)
    make_bmesh_beveled_box(
        bm, (cx, fc_y, cz + vh * 0.5 - frame_t * 0.5), (vw, frame_depth, frame_t),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )
    make_bmesh_beveled_box(
        bm, (cx, fc_y, cz - vh * 0.5 + frame_t * 0.5), (vw, frame_depth, frame_t),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )
    make_bmesh_beveled_box(
        bm, (cx - vw * 0.5 + frame_t * 0.5, fc_y, cz), (frame_t, frame_depth, vh - frame_t * 2.0 + 0.004),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )
    make_bmesh_beveled_box(
        bm, (cx + vw * 0.5 - frame_t * 0.5, fc_y, cz), (frame_t, frame_depth, vh - frame_t * 2.0 + 0.004),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )

    slat_count = 6
    inner_h = vh - frame_t * 2.0 - 0.024
    inner_w = vw - frame_t * 2.0 - 0.012
    tilt = mathutils.Matrix.Rotation(face_sign * math.radians(-30.0), 4, "X")
    for i in range(slat_count):
        t = i / float(slat_count - 1)
        sz = (cz - inner_h * 0.5) + t * inner_h
        make_bmesh_beveled_box(
            bm, (cx, base_y + face_sign * 0.014, sz), (inner_w, 0.024, 0.010),
            bevel_width=0.002, segments=1, mat_idx=MAT_IDX_STEEL, rot=tilt,
        )

    for bx in (cx - vw * 0.5 + 0.014, cx - 0.18, cx + 0.18, cx + vw * 0.5 - 0.014):
        add_bolt(bm, bx, proud_y, cz + vh * 0.5 - 0.014, face_sign, radius=0.0065, depth=0.006)
        add_bolt(bm, bx, proud_y, cz - vh * 0.5 + 0.014, face_sign, radius=0.0065, depth=0.006)
    add_bolt(bm, cx - vw * 0.5 + 0.014, proud_y, cz, face_sign, radius=0.0065, depth=0.006)
    add_bolt(bm, cx + vw * 0.5 - 0.014, proud_y, cz, face_sign, radius=0.0065, depth=0.006)


def add_hinges(bm: bmesh.types.BMesh) -> None:
    """Three chunky stacked-knuckle hinge barrels strictly centered along x=0.0, y=0.0."""
    for hz in HINGE_ZS:
        for dz in (-0.056, 0.0, 0.056):
            add_cylinder(bm, (0.0, 0.0, hz + dz), radius=0.020, depth=0.050, segments=16, mat_idx=MAT_IDX_GUNMETAL)
        for dz in (-0.085, 0.085):
            add_cylinder(bm, (0.0, 0.0, hz + dz), radius=0.0225, depth=0.010, segments=16, mat_idx=MAT_IDX_GUNMETAL)
        for face_sign in (-1.0, 1.0):
            ly = face_sign * (HALF_T + 0.0045)
            make_bmesh_beveled_box(
                bm, (0.070, ly, hz), (0.140, 0.013, 0.140),
                bevel_width=0.003, segments=1, mat_idx=MAT_IDX_GUNMETAL,
            )
            for bx in (0.042, 0.106):
                for bz in (hz - 0.042, hz + 0.042):
                    add_bolt(bm, bx, face_sign * (HALF_T + 0.011), bz, face_sign, radius=0.0075, depth=0.007)


def add_lever_and_lock_plate(bm: bmesh.types.BMesh) -> None:
    """Armored lock plate, ergonomic lever handle, guard bar, keypad housing (+Y exterior), and inner handle (-Y)."""
    make_bmesh_beveled_box(
        bm, (1.15, HALF_T + 0.004, 1.145), (0.34, 0.012, 0.51),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )
    plate_front_y = HALF_T + 0.010
    for bx in (1.005, 1.295):
        for bz in (0.915, 1.245, 1.375):
            add_bolt(bm, bx, plate_front_y, bz, 1.0, radius=0.007, depth=0.0065)

    hx, hz = 1.07, 1.05
    make_bmesh_beveled_box(
        bm, (hx, plate_front_y + 0.006, hz), (0.072, 0.012, 0.19),
        bevel_width=0.004, segments=1, mat_idx=MAT_IDX_STEEL,
    )
    rot_y = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    add_cylinder(
        bm, (hx, plate_front_y + 0.020, hz), radius=0.018, depth=0.022, segments=14,
        mat_idx=MAT_IDX_GUNMETAL, rot=rot_y,
    )
    lever_pts = [
        mathutils.Vector((hx, plate_front_y + 0.026, hz)),
        mathutils.Vector((hx, plate_front_y + 0.044, hz)),
        mathutils.Vector((hx - 0.018, plate_front_y + 0.050, hz)),
        mathutils.Vector((hx - 0.130, plate_front_y + 0.050, hz)),
        mathutils.Vector((hx - 0.148, plate_front_y + 0.042, hz)),
        mathutils.Vector((hx - 0.152, plate_front_y + 0.024, hz)),
    ]
    sweep_tube(bm, lever_pts, radius=0.0115, radial_segs=12, mat_idx=MAT_IDX_GUNMETAL)

    guard_pts = [
        mathutils.Vector((1.11, plate_front_y + 0.004, 0.942)),
        mathutils.Vector((1.11, plate_front_y + 0.036, 0.942)),
        mathutils.Vector((1.09, plate_front_y + 0.042, 0.942)),
        mathutils.Vector((0.94, plate_front_y + 0.042, 0.942)),
        mathutils.Vector((0.92, plate_front_y + 0.036, 0.942)),
        mathutils.Vector((0.92, plate_front_y + 0.004, 0.942)),
    ]
    sweep_tube(bm, guard_pts, radius=0.0065, radial_segs=10, mat_idx=MAT_IDX_GUNMETAL)

    add_cylinder(
        bm, (hx, plate_front_y + 0.013, 0.992), radius=0.015, depth=0.010, segments=14,
        mat_idx=MAT_IDX_BRASS, rot=rot_y,
    )
    make_bmesh_beveled_box(
        bm, (hx, plate_front_y + 0.019, 0.992), (0.0045, 0.004, 0.014),
        bevel_width=0.001, segments=1, mat_idx=MAT_IDX_GUNMETAL,
    )

    # Recessed dark keypad housing on +Y exterior, framed cleanly around the 0.11 x 0.018 x 0.028 LED visor.
    kx, kz = 1.16, 1.28
    make_bmesh_beveled_box(bm, (kx, 0.050, 1.242), (0.146, 0.008, 0.152), bevel_width=0.003, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    make_bmesh_beveled_box(bm, (kx - 0.064, 0.062, kz), (0.018, 0.022, 0.048), bevel_width=0.0025, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    make_bmesh_beveled_box(bm, (kx + 0.064, 0.062, kz), (0.018, 0.022, 0.048), bevel_width=0.0025, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    make_bmesh_beveled_box(bm, (kx, 0.065, kz + 0.021), (0.146, 0.028, 0.014), bevel_width=0.003, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    make_bmesh_beveled_box(bm, (kx, 0.062, kz - 0.020), (0.146, 0.022, 0.012), bevel_width=0.002, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    for row in range(4):
        for col in range(3):
            bx = kx + (col - 1) * 0.028
            bz = 1.240 - row * 0.018
            make_bmesh_beveled_box(bm, (bx, 0.058, bz), (0.017, 0.009, 0.011), bevel_width=0.002, segments=1, mat_idx=MAT_IDX_STEEL)

    # Interior lever handle sits on -Y face (inside the lockup).
    in_y = -(HALF_T + 0.005)
    make_bmesh_beveled_box(bm, (1.18, in_y, 1.05), (0.076, 0.014, 0.20), bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    add_cylinder(bm, (1.18, in_y - 0.014, 1.05), radius=0.017, depth=0.022, segments=14, mat_idx=MAT_IDX_GUNMETAL, rot=rot_y)
    in_lever_pts = [
        mathutils.Vector((1.18, in_y - 0.022, 1.05)),
        mathutils.Vector((1.18, in_y - 0.040, 1.05)),
        mathutils.Vector((1.162, in_y - 0.046, 1.05)),
        mathutils.Vector((1.052, in_y - 0.046, 1.05)),
        mathutils.Vector((1.036, in_y - 0.038, 1.05)),
        mathutils.Vector((1.032, in_y - 0.020, 1.05)),
    ]
    sweep_tube(bm, in_lever_pts, radius=0.011, radial_segs=12, mat_idx=MAT_IDX_GUNMETAL)
