"""Procedural brake hardware, intakes, liners, and taillight housing helpers for sports_car.glb."""

from __future__ import annotations

import math
from dataclasses import dataclass
import bmesh
import bpy
import mathutils


@dataclass(frozen=True)
class WheelHub:
    label: str
    side_sign: float
    is_front: bool
    center_y: float
    center_z: float
    tire_radius: float
    spoke_inner_abs_x: float


def _link_mesh(name: str, bm: bmesh.types.BMesh, smooth: bool = False) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    obj.data.update()
    return obj


def build_front_intake_radiator() -> bpy.types.Object:
    """Build a recessed matte-charcoal curved radiator wall and grille vanes inside the front intake."""
    bm = bmesh.new()
    n_x, x_max, z_bot, z_top, y_back = 12, 0.80, 0.195, 0.455, 1.72
    _y_front = lambda x: 2.09 - 0.21 * ((x / x_max) ** 2)
    f_bot, f_top, b_bot, b_top = [], [], [], []
    for i in range(n_x + 1):
        x = -x_max + 2.0 * x_max * (i / float(n_x))
        yf = _y_front(x)
        f_bot.append(bm.verts.new((x, yf, z_bot)))
        f_top.append(bm.verts.new((x, yf, z_top)))
        b_bot.append(bm.verts.new((x, y_back, z_bot)))
        b_top.append(bm.verts.new((x, y_back, z_top)))
    for i in range(n_x):
        bm.faces.new((f_bot[i], f_bot[i + 1], f_top[i + 1], f_top[i]))
        bm.faces.new((b_top[i], b_top[i + 1], b_bot[i + 1], b_bot[i]))
        bm.faces.new((f_top[i], f_top[i + 1], b_top[i + 1], b_top[i]))
        bm.faces.new((b_bot[i], b_bot[i + 1], f_bot[i + 1], f_bot[i]))
    bm.faces.new((b_bot[0], f_bot[0], f_top[0], b_top[0]))
    bm.faces.new((f_bot[-1], b_bot[-1], b_top[-1], f_top[-1]))
    for z_slat in (0.285, 0.355):
        h, y_off = 0.011, 0.028
        for i in range(n_x):
            x0, x1 = -x_max + 2.0 * x_max * (i / float(n_x)), -x_max + 2.0 * x_max * ((i + 1) / float(n_x))
            y0b, y1b = _y_front(x0), _y_front(x1)
            y0f, y1f = y0b + y_off, y1b + y_off
            v00, v10 = bm.verts.new((x0, y0b, z_slat - h)), bm.verts.new((x1, y1b, z_slat - h))
            v11, v01 = bm.verts.new((x1, y1b, z_slat + h)), bm.verts.new((x0, y0b, z_slat + h))
            w00, w10 = bm.verts.new((x0, y0f, z_slat - h)), bm.verts.new((x1, y1f, z_slat - h))
            w11, w01 = bm.verts.new((x1, y1f, z_slat + h)), bm.verts.new((x0, y0f, z_slat + h))
            bm.faces.new((w00, w10, w11, w01))
            bm.faces.new((v01, v11, w11, w01))
            bm.faces.new((w00, w10, v10, v00))
    y_cb = _y_front(0.0)
    mat = mathutils.Matrix.Translation((0.0, y_cb + 0.016, (z_bot + z_top) * 0.5)) @ mathutils.Matrix.Diagonal((0.016, 0.032, z_top - z_bot, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    return _link_mesh("front_intake_radiator", bm, smooth=False)


def build_wheel_well_liner(
    name: str, side_sign: float, cy: float, cz: float, radius: float, x_in: float, x_out: float, segs: int = 14
) -> bpy.types.Object:
    """Build a dark matte closed inner wheel-well backing arch to seal horizontal side gaps."""
    bm = bmesh.new()
    ang_start, ang_end = math.radians(-18.0), math.radians(198.0)
    x0, x1 = side_sign * x_in, side_sign * x_out
    ring_in, ring_out = [], []
    for i in range(segs + 1):
        a = ang_start + (ang_end - ang_start) * (i / float(segs))
        y, z = cy + math.cos(a) * radius, max(0.20, cz + math.sin(a) * radius)
        ring_in.append(bm.verts.new((x0, y, z)))
        ring_out.append(bm.verts.new((x1, y, z)))
    for i in range(segs):
        bm.faces.new((ring_in[i], ring_out[i], ring_out[i + 1], ring_in[i + 1]))
    hub_in = bm.verts.new((x0, cy, 0.22))
    for i in range(segs):
        bm.faces.new((hub_in, ring_in[i], ring_in[i + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for is_disk in (False, True):
        src_faces = [f for f in bm.faces if (hub_in in f.verts) == is_disk]
        dups = [g for g in bmesh.ops.duplicate(bm, geom=src_faces)["geom"] if isinstance(g, bmesh.types.BMFace)]
        bmesh.ops.reverse_faces(bm, faces=dups)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons:
        p.use_smooth = False
    obj.data.update()
    return obj


def compute_wheel_hubs(tires_obj: bpy.types.Object, rims_obj: bpy.types.Object) -> list[WheelHub]:
    """Compute exact wheel hub centers and spoke clearance from actual tire/rim geometry."""
    hubs: list[WheelHub] = []
    for label, side_sign, is_front in (("RL", -1.0, False), ("RR", 1.0, False), ("FL", -1.0, True), ("FR", 1.0, True)):
        in_y = (lambda y: y > 0.0) if is_front else (lambda y: y < 0.0)
        tv = [v.co for v in tires_obj.data.vertices if v.co.x * side_sign > 0.2 and in_y(v.co.y)]
        rv = [v.co for v in rims_obj.data.vertices if v.co.x * side_sign > 0.2 and in_y(v.co.y)]
        if not tv or not rv:
            continue
        cy = (min(v.y for v in tv) + max(v.y for v in tv)) * 0.5
        cz = (min(v.z for v in tv) + max(v.z for v in tv)) * 0.5
        tire_r = (max(v.z for v in tv) - min(v.z for v in tv)) * 0.5
        spoke_xs = [abs(v.x) for v in rv if 0.11 < math.hypot(v.y - cy, v.z - cz) < 0.24]
        hubs.append(WheelHub(label, side_sign, is_front, cy, cz, tire_r, min(spoke_xs) if spoke_xs else 0.850))
    return hubs


def _add_ventilated_rotor(bm: bmesh.types.BMesh, hub: WheelHub) -> None:
    """Add a chamfered brake rotor disc with perimeter ventilation groove and raised hub hat."""
    sx = hub.side_sign
    r_outer = 0.206 if hub.is_front else 0.194
    r_mid = 0.118 if hub.is_front else 0.110
    x_out = sx * (hub.spoke_inner_abs_x - 0.015)
    x_in = sx * (hub.spoke_inner_abs_x - 0.041)
    x_g0 = sx * (hub.spoke_inner_abs_x - 0.023)
    x_g1 = sx * (hub.spoke_inner_abs_x - 0.033)
    x_hat = sx * (hub.spoke_inner_abs_x - 0.006)
    x_cap = sx * (hub.spoke_inner_abs_x - 0.045)
    segs = 28

    prof = [
        (x_hat, 0.045), (x_hat, 0.098), (x_out, r_mid), (x_out, r_outer),
        (x_g0, r_outer), (x_g0, r_outer - 0.010), (x_g1, r_outer - 0.010), (x_g1, r_outer),
        (x_in, r_outer), (x_in, r_mid), (x_cap, 0.098), (x_cap, 0.045),
    ]
    rings = [
        [bm.verts.new((px, hub.center_y + math.cos(2.0 * math.pi * i / segs) * pr, hub.center_z + math.sin(2.0 * math.pi * i / segs) * pr)) for i in range(segs)]
        for px, pr in prof
    ]
    for k in range(len(rings)):
        r0, r1 = rings[k], rings[(k + 1) % len(rings)]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    for i in range(14):
        a = 2.0 * math.pi * (i / 14.0)
        pts = [(hub.center_y + math.cos(ang) * rad, hub.center_z + math.sin(ang) * rad) for ang in (a - 0.022, a + 0.022) for rad in (r_outer - 0.009, r_outer + 0.001)]
        v_o, v_i = [bm.verts.new((x_g0, y, z)) for y, z in pts], [bm.verts.new((x_g1, y, z)) for y, z in pts]
        bm.faces.new((v_o[1], v_o[3], v_i[3], v_i[1]))
        bm.faces.new((v_o[0], v_o[1], v_i[1], v_i[0]))
        bm.faces.new((v_o[3], v_o[2], v_i[2], v_i[3]))

    x_slot = sx * (hub.spoke_inner_abs_x - 0.0135)
    for i in range(10):
        a = 2.0 * math.pi * (i / 10.0) + 0.14
        aw = 0.030
        bm.faces.new((
            bm.verts.new((x_slot, hub.center_y + math.cos(a - aw) * (r_mid + 0.008), hub.center_z + math.sin(a - aw) * (r_mid + 0.008))),
            bm.verts.new((x_slot, hub.center_y + math.cos(a + aw) * (r_mid + 0.008), hub.center_z + math.sin(a + aw) * (r_mid + 0.008))),
            bm.verts.new((x_slot, hub.center_y + math.cos(a + aw + 0.08) * (r_outer - 0.008), hub.center_z + math.sin(a + aw + 0.08) * (r_outer - 0.008))),
            bm.verts.new((x_slot, hub.center_y + math.cos(a - aw + 0.08) * (r_outer - 0.008), hub.center_z + math.sin(a - aw + 0.08) * (r_outer - 0.008))),
        ))


def _add_caliper(bm: bmesh.types.BMesh, hub: WheelHub) -> None:
    """Add a contoured multi-piston brake caliper straddling the rotor toward wheelbase center."""
    sx = hub.side_sign
    center_deg, half_span = (172.0, 27.0) if hub.is_front else (10.0, 23.0)
    r_in, r_out = (0.138, 0.228) if hub.is_front else (0.132, 0.214)
    x_out = sx * (hub.spoke_inner_abs_x - 0.007)
    x_in = sx * (hub.spoke_inner_abs_x - 0.056)
    arc_segs, ch = 7, 0.009
    c_rings: list[list[bmesh.types.BMVert]] = []
    for i in range(arc_segs + 1):
        t = i / float(arc_segs)
        ang = math.radians(center_deg - half_span + 2.0 * half_span * t)
        taper = 1.0 - 0.12 * ((t * 2.0 - 1.0) ** 2)
        ri, ro = r_in + (1.0 - taper) * 0.012, r_out - (1.0 - taper) * 0.012
        prof = [
            (x_out, ri + ch), (x_out - sx * ch, ri), (x_in + sx * ch, ri), (x_in, ri + ch),
            (x_in, ro - ch), (x_in + sx * ch, ro), (x_out - sx * ch, ro), (x_out, ro - ch),
        ]
        c_rings.append([bm.verts.new((px, hub.center_y + math.cos(ang) * pr, hub.center_z + math.sin(ang) * pr)) for px, pr in prof])
    n_p = len(c_rings[0])
    for i in range(arc_segs):
        a, b = c_rings[i], c_rings[i + 1]
        for k in range(n_p):
            bm.faces.new((a[k], a[(k + 1) % n_p], b[(k + 1) % n_p], b[k]))
    bm.faces.new(c_rings[0][::-1])
    bm.faces.new(c_rings[-1])


def build_brake_rotors_and_calipers(hubs: list[WheelHub]) -> tuple[bpy.types.Object, bpy.types.Object]:
    """Return (rotors_obj, calipers_obj) for all hubs (merge into car_rims / car_body)."""
    bm_r, bm_c = bmesh.new(), bmesh.new()
    for hub in hubs:
        _add_ventilated_rotor(bm_r, hub)
        _add_caliper(bm_c, hub)
    return _link_mesh("procedural_brake_rotors", bm_r, smooth=True), _link_mesh("procedural_brake_calipers", bm_c, smooth=False)


def _taillight_ring_centers(taillights_obj: bpy.types.Object) -> list[tuple[float, float, float, float]]:
    """Compute (cx, y_rear, cz, r_outer) for left and right circular taillight openings."""
    centers = []
    for side_sign in (-1.0, 1.0):
        pts = [v.co for v in taillights_obj.data.vertices if v.co.x * side_sign > 0.45 and -2.18 < v.co.y < -1.90]
        if len(pts) < 6:
            continue
        ymin = min(p.y for p in pts)
        rear = [p for p in pts if p.y < ymin + 0.025] or pts
        cx = (min(p.x for p in rear) + max(p.x for p in rear)) * 0.5
        cz = (min(p.z for p in rear) + max(p.z for p in rear)) * 0.5
        rx = (max(p.x for p in rear) - min(p.x for p in rear)) * 0.5
        rz = (max(p.z for p in rear) - min(p.z for p in rear)) * 0.5
        centers.append((cx, ymin, cz, max(0.068, min(0.082, (rx + rz) * 0.5))))
    return centers


def build_taillight_reflector_housing(taillights_obj: bpy.types.Object) -> bpy.types.Object:
    """Build solid closed concave dark reflector cups behind every taillight opening."""
    bm = bmesh.new()
    segs = 24
    for cx, y_rear, cz, r_ring in _taillight_ring_centers(taillights_obj):
        r_cup = r_ring + 0.006
        y_rim = y_rear + 0.012
        y_dish = y_rear + 0.044
        y_back = y_rear + 0.085
        outer_f, outer_b, mid_r, inner_r = [], [], [], []
        for i in range(segs):
            a = 2.0 * math.pi * (i / float(segs))
            ca, sa = math.cos(a), math.sin(a)
            outer_f.append(bm.verts.new((cx + ca * r_cup, y_rim, cz + sa * r_cup)))
            outer_b.append(bm.verts.new((cx + ca * (r_cup * 0.90), y_back, cz + sa * (r_cup * 0.90))))
            mid_r.append(bm.verts.new((cx + ca * (r_cup * 0.65), y_dish - 0.008, cz + sa * (r_cup * 0.65))))
            inner_r.append(bm.verts.new((cx + ca * (r_cup * 0.28), y_dish + 0.004, cz + sa * (r_cup * 0.28))))
        center_v = bm.verts.new((cx, y_dish + 0.008, cz))
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((outer_f[i], outer_f[j], outer_b[j], outer_b[i]))
            bm.faces.new((outer_f[i], mid_r[i], mid_r[j], outer_f[j]))
            bm.faces.new((mid_r[i], inner_r[i], inner_r[j], mid_r[j]))
            bm.faces.new((inner_r[i], center_v, inner_r[j]))
        bm.faces.new(outer_b[::-1])

    c_pts = [v.co for v in taillights_obj.data.vertices if abs(v.co.x) < 0.32 and -2.18 < v.co.y < -1.95 and v.co.z > 0.85]
    if c_pts:
        x0, x1 = min(p.x for p in c_pts), max(p.x for p in c_pts)
        z0, z1 = min(p.z for p in c_pts), max(p.z for p in c_pts) - 0.002
        y_f = min(p.y for p in c_pts) + 0.012
        mat = mathutils.Matrix.Translation(((x0 + x1) * 0.5, y_f + 0.012, (z0 + z1) * 0.5)) @ mathutils.Matrix.Diagonal((x1 - x0, 0.024, max(0.006, z1 - z0), 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    return _link_mesh("taillight_reflector_housing", bm, smooth=True)


def rebuild_flush_taillight_rings(taillights_obj: bpy.types.Object) -> tuple[bpy.types.Object, list[tuple[float, float, float, float]]]:
    """Replace noisy outer rings with clean recessed ruby LED torus rings + flush center stop lamp."""
    ring_specs = _taillight_ring_centers(taillights_obj)

    # Preserve center high-mounted stop lamp only, tucked flush inward with SOLIDIFY(offset=-1.0).
    bpy.ops.object.select_all(action="DESELECT")
    taillights_obj.select_set(True)
    bpy.context.view_layer.objects.active = taillights_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(taillights_obj.data)
    outer_faces = [f for f in bm.faces if abs(f.calc_center_median().x) >= 0.30]
    if outer_faces:
        bmesh.ops.delete(bm, geom=outer_faces, context="FACES")
    bmesh.update_edit_mesh(taillights_obj.data)
    bpy.ops.object.mode_set(mode="OBJECT")

    for v in taillights_obj.data.vertices:
        if v.co.y < -1.95:
            v.co.y += 0.002
    taillights_obj.data.update()
    sol = taillights_obj.modifiers.new(name="FlushLensSolidify", type="SOLIDIFY")
    sol.solidify_mode = "EXTRUDE"
    sol.thickness = 0.006
    sol.offset = -1.0
    sol.use_even_offset = False
    sol.use_rim = True
    sol.thickness_clamp = 1.0
    bpy.ops.object.modifier_apply(modifier=sol.name)

    # Add silky-smooth circular Ferrari 458 ruby LED torus rings flush inside the dark bezels.
    bm_ring = bmesh.new()
    u_segs, v_segs = 32, 10
    for cx, y_rear, cz, r_outer in ring_specs:
        r_tube = 0.0115
        r_major = r_outer - r_tube - 0.004
        y_center = y_rear + r_tube * 0.85
        grid = []
        for ui in range(u_segs):
            u = 2.0 * math.pi * (ui / float(u_segs))
            cu, su = math.cos(u), math.sin(u)
            loop = []
            for vi in range(v_segs):
                v = 2.0 * math.pi * (vi / float(v_segs))
                rad = r_major + math.cos(v) * r_tube
                loop.append(bm_ring.verts.new((cx + cu * rad, y_center - math.sin(v) * r_tube, cz + su * rad)))
            grid.append(loop)
        for ui in range(u_segs):
            un = (ui + 1) % u_segs
            for vi in range(v_segs):
                vn = (vi + 1) % v_segs
                bm_ring.faces.new((grid[ui][vi], grid[un][vi], grid[un][vn], grid[ui][vn]))
    rings_obj = _link_mesh("taillight_led_rings", bm_ring, smooth=True)
    rings_obj.data.materials.clear()
    if taillights_obj.data.materials:
        rings_obj.data.materials.append(taillights_obj.data.materials[0])

    bpy.ops.object.select_all(action="DESELECT")
    taillights_obj.select_set(True)
    rings_obj.select_set(True)
    bpy.context.view_layer.objects.active = taillights_obj
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = "car_taillights"
    joined.data.name = "car_taillights"
    joined.data.update()
    return joined, ring_specs
