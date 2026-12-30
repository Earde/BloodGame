"""Modular Blender 5.3 builder for hero vehicle asset (sports_car.glb)."""

from __future__ import annotations

import math
import os
import bmesh
import bpy

from lib.blender_utils import (
    SOURCES_DIR,
    apply_transform_and_unparent,
    box_matrix,
    clear_scene,
    decimate_object,
    drop_unused_images,
    export_glb,
    join_and_assign,
    mesh_objs,
    normalize_root_and_center,
    reground_z0,
    tri_count,
    world_bounds,
)
from lib.pbr_materials import (
    apply_edge_split,
    assign_mat_no_rejoin,
    clean_weld_and_normals,
    delete_faces_in_edit,
    make_clearcoat_paint_mat,
    make_emissive_mat,
    make_matte_dielectric_mat,
    make_satin_alloy_mat,
    make_tinted_glass_mat,
)

DROP_NAMES = ("carpet", "steering_", "interior_light")

TRIM_SUB_BUDGETS = {
    "grills": 850,
    "chrome": 850,
    "plastic_gray": 1100,
    "interior_dark": 950,
    "wipers": 150,
    "metal": 220,
    "leather": 750,
    "carbon_fibre_trim": 200,
    "trim": 120,
    "yellow_trim": 60,
}

TARGET_BUDGETS = {
    "car_body": 14300,
    "car_glass": 1400,
    "car_tires": 1800,
    "car_rims": 3000,
    "car_trim": 6000,
    "car_headlights": 1100,
    "car_taillights": 1800,
}


def _build_role_materials() -> dict[str, bpy.types.Material]:
    return {
        "car_body": make_clearcoat_paint_mat("mat_car_body", (1.0, 1.0, 1.0, 1.0), 0.20, 0.32),
        "car_glass": make_tinted_glass_mat("mat_car_glass", (0.04, 0.08, 0.14, 0.54), 0.04, 0.28),
        "car_tires": make_matte_dielectric_mat("mat_car_tires", (0.015, 0.017, 0.022, 1.0), 0.88, 0.0),
        "car_rims": make_satin_alloy_mat("mat_car_rims", (0.52, 0.56, 0.62, 1.0), 0.34, 0.86),
        "car_trim": make_matte_dielectric_mat("mat_car_trim", (0.018, 0.020, 0.024, 1.0), 0.78, 0.18),
        "car_headlights": make_emissive_mat(
            "mat_car_headlights", (1.0, 0.94, 0.80, 1.0), 0.10, (1.0, 0.92, 0.76, 1.0), 3.2
        ),
        "car_taillights": make_emissive_mat(
            "mat_car_taillights", (0.28, 0.002, 0.002, 1.0), 0.30, (1.0, 0.003, 0.003, 1.0), 1.6
        ),
    }


def _build_smooth_drl_ribbon(src_obj: bpy.types.Object, side_sign: float) -> bpy.types.Object | None:
    """Build a continuous sleek emissive DRL strip tracing one side's LED beads."""
    pts = [v.co.copy() for v in src_obj.data.vertices if v.co.y > 1.2 and (v.co.x * side_sign) > 0.0]
    if len(pts) < 6:
        return None
    pts.sort(key=lambda p: p.y)
    y_min, y_max = pts[0].y, pts[-1].y
    n_bins = 12
    spine = []
    for i in range(n_bins):
        lo = y_min + (y_max - y_min) * (i / n_bins)
        hi = y_min + (y_max - y_min) * ((i + 1) / n_bins) + (1e-4 if i == n_bins - 1 else 0.0)
        grp = [p for p in pts if lo <= p.y < hi]
        if grp:
            avg = sum(grp, start=pts[0] * 0.0) / len(grp)
            avg.y += 0.008
            avg.z += 0.003
            spine.append(avg)
    if len(spine) < 3:
        return None

    curve_data = bpy.data.curves.new(name=f"drl_ribbon_{'r' if side_sign > 0 else 'l'}", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = 6
    curve_data.bevel_depth = 0.0115
    curve_data.bevel_resolution = 2
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new(type="POLY")
    spline.points.add(len(spine) - 1)
    for idx, p in enumerate(spine):
        spline.points[idx].co = (p.x, p.y, p.z, 1.0)

    cobj = bpy.data.objects.new(curve_data.name, curve_data)
    bpy.context.scene.collection.objects.link(cobj)
    bpy.ops.object.select_all(action="DESELECT")
    cobj.select_set(True)
    bpy.context.view_layer.objects.active = cobj
    bpy.ops.object.convert(target="MESH")
    mesh_obj = bpy.context.view_layer.objects.active
    for p in mesh_obj.data.polygons:
        p.use_smooth = True
    mesh_obj.data.update()
    return mesh_obj


def _build_front_intake_radiator() -> bpy.types.Object:
    """Build a recessed matte-charcoal curved radiator wall and grille vanes inside the front intake."""
    bm = bmesh.new()
    n_x, x_max, z_bot, z_top, y_back = 12, 0.80, 0.195, 0.455, 1.72

    def _y_front(x: float) -> float:
        t = x / x_max
        return 2.09 - 0.21 * (t * t)

    front_bot, front_top, back_bot, back_top = [], [], [], []
    for i in range(n_x + 1):
        x = -x_max + 2.0 * x_max * (i / float(n_x))
        yf = _y_front(x)
        front_bot.append(bm.verts.new((x, yf, z_bot)))
        front_top.append(bm.verts.new((x, yf, z_top)))
        back_bot.append(bm.verts.new((x, y_back, z_bot)))
        back_top.append(bm.verts.new((x, y_back, z_top)))

    for i in range(n_x):
        bm.faces.new((front_bot[i], front_bot[i + 1], front_top[i + 1], front_top[i]))
        bm.faces.new((back_top[i], back_top[i + 1], back_bot[i + 1], back_bot[i]))
        bm.faces.new((front_top[i], front_top[i + 1], back_top[i + 1], back_top[i]))
        bm.faces.new((back_bot[i], back_bot[i + 1], front_bot[i + 1], front_bot[i]))
    bm.faces.new((back_bot[0], front_bot[0], front_top[0], back_top[0]))
    bm.faces.new((front_bot[-1], back_bot[-1], back_top[-1], front_top[-1]))

    for z_slat in (0.285, 0.355):
        h, y_off = 0.011, 0.028
        for i in range(n_x):
            x0 = -x_max + 2.0 * x_max * (i / float(n_x))
            x1 = -x_max + 2.0 * x_max * ((i + 1) / float(n_x))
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
    y_cf = y_cb + 0.032
    bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=box_matrix((0.0, (y_cf + y_cb) * 0.5, (z_bot + z_top) * 0.5), (0.016, y_cf - y_cb, z_top - z_bot)),
    )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("front_intake_radiator")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("front_intake_radiator", me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _build_wheel_well_liner(
    name: str, side_sign: float, cy: float, cz: float, radius: float, x_in: float, x_out: float, segs: int = 16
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
    arch_faces = [f for f in bm.faces if hub_in not in f.verts]
    dup_faces = [g for g in bmesh.ops.duplicate(bm, geom=arch_faces)["geom"] if isinstance(g, bmesh.types.BMFace)]
    bmesh.ops.reverse_faces(bm, faces=dup_faces)

    disk_faces = [f for f in bm.faces if hub_in in f.verts]
    dup_disk = [g for g in bmesh.ops.duplicate(bm, geom=disk_faces)["geom"] if isinstance(g, bmesh.types.BMFace)]
    bmesh.ops.reverse_faces(bm, faces=dup_disk)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons:
        p.use_smooth = False
    obj.data.update()
    return obj


def _bucket_meshes() -> dict[str, list[bpy.types.Object]]:
    buckets: dict[str, list[bpy.types.Object]] = {role: [] for role in TARGET_BUDGETS}
    for o in list(mesh_objs()):
        nl = o.name.lower()
        if nl == "body":
            buckets["car_body"].append(o)
        elif nl == "glass":
            buckets["car_glass"].append(o)
        elif nl.startswith("tire"):
            buckets["car_tires"].append(o)
        elif nl.startswith("wheel") or nl.startswith("rim_") or nl.startswith("nuts"):
            buckets["car_rims"].append(o)
        elif nl in ("lights", "leds"):
            buckets["car_headlights"].append(o)
        elif nl in ("lights_red", "brakes"):
            buckets["car_taillights"].append(o)
        else:
            buckets["car_trim"].append(o)
    return buckets


def _prep_taillights(buckets: dict[str, list[bpy.types.Object]]) -> None:
    for tlo in buckets["car_taillights"]:
        if tlo.name.lower() != "lights_red":
            clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True)
            continue
        removed = clean_weld_and_normals(
            tlo, merge_dist=0.0005, recalc_normals=True, delete_faces_pred=lambda f: f.calc_center_median().y > -1.0
        )
        print(f"  Removed {removed} stray interior faces from lights_red")
        bpy.ops.object.select_all(action="DESELECT")
        tlo.select_set(True)
        bpy.context.view_layer.objects.active = tlo
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(tlo.data)
        low_faces = [f for f in bm.faces if f.calc_center_median().z < 0.65]
        if low_faces:
            bpy.ops.mesh.select_all(action="DESELECT")
            for f in low_faces:
                f.select = True
            bmesh.update_edit_mesh(tlo.data)
            bpy.ops.mesh.separate(type="SELECTED")
            bpy.ops.object.mode_set(mode="OBJECT")
            for sel_o in list(bpy.context.selected_objects):
                if sel_o != tlo:
                    sel_o.name = "rear_lower_reflectors_trim"
                    buckets["car_trim"].append(sel_o)
                    print(f"  Moved {len(low_faces)} low rear reflector faces (z<0.65) from lights_red -> car_trim")
        else:
            bpy.ops.object.mode_set(mode="OBJECT")


def _prep_trim_buckets(trim_objs: list[bpy.types.Object]) -> list[bpy.types.Object]:
    kept: list[bpy.types.Object] = []
    for tr in trim_objs:
        nl = tr.name.lower()
        clean_weld_and_normals(tr, merge_dist=0.0005, recalc_normals=True)
        if nl.startswith("brake"):
            decimate_object(tr, 120, preserve_sharp=False)
        elif not nl.startswith("centre"):
            decimate_object(tr, TRIM_SUB_BUDGETS.get(nl, 180), preserve_sharp=(nl == "grills"), sharp_angle_deg=42.0)
            if nl in ("interior_dark", "plastic_gray"):
                n_del = delete_faces_in_edit(
                    tr,
                    lambda f: (
                        (0.56 < abs(f.calc_center_median().x) < 0.80 and f.calc_center_median().y > 1.835 and 0.54 < f.calc_center_median().z < 0.68)
                        or any(0.56 < abs(v.co.x) < 0.80 and v.co.y > 1.855 and 0.55 < v.co.z < 0.67 for v in f.verts)
                    ),
                )
                if n_del:
                    print(f"  Removed {n_del} headlight-blocking faces from {nl}")
        kept.append(tr)
    return kept


def _finalize_car_trim(joined: bpy.types.Object, trim_mat: bpy.types.Material) -> bpy.types.Object:
    n_flaps = delete_faces_in_edit(
        joined,
        lambda f: (
            0.50 < abs(f.calc_center_median().x) < 0.70
            and -0.64 < f.calc_center_median().y < -0.43
            and f.calc_center_median().z > 1.03
        ),
    )
    if n_flaps:
        print(f"  Removed {n_flaps} stray vertical flap faces behind seats from car_trim")

    extra_trim = [
        _build_front_intake_radiator(),
        _build_wheel_well_liner("wheel_well_rl", -1.0, -1.490, 0.357, 0.398, 0.56, 0.902, segs=14),
        _build_wheel_well_liner("wheel_well_rr", +1.0, -1.491, 0.357, 0.398, 0.56, 0.902, segs=14),
    ]
    for eo in extra_trim:
        assign_mat_no_rejoin(eo, trim_mat)
    bpy.ops.object.select_all(action="DESELECT")
    joined.select_set(True)
    for eo in extra_trim:
        eo.select_set(True)
    bpy.context.view_layer.objects.active = joined
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = "car_trim"
    joined.data.name = "car_trim"
    joined.data.validate(verbose=False)
    joined.data.update()
    return joined


def build_sports_car(out_dir: str) -> None:
    print("\n--- Building sports_car.glb (Ferrari 458 Spider) ---")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(SOURCES_DIR, "ferrari.glb"))

    for o in list(mesh_objs()):
        if any(k in o.name.lower() for k in DROP_NAMES):
            bpy.data.objects.remove(o, do_unlink=True)

    objs = mesh_objs()
    apply_transform_and_unparent(objs)
    lights_obj, red_obj = bpy.data.objects.get("lights"), bpy.data.objects.get("lights_red")
    rot_z = 0.0
    if lights_obj and red_obj:
        lmin, lmax = world_bounds([lights_obj])
        rmin, rmax = world_bounds([red_obj])
        ly, ry = (lmin[1] + lmax[1]) * 0.5, (rmin[1] + rmax[1]) * 0.5
        if ly < ry:
            rot_z = math.pi
        print(f"  Ferrari axis check: lights_y={ly:.3f} red_y={ry:.3f} -> rot_z={rot_z:.2f}")

    normalize_root_and_center(objs, rot_z_rad=rot_z, target_axis=1, target_size=4.52)
    buckets = _bucket_meshes()

    for go in buckets["car_glass"]:
        removed = clean_weld_and_normals(
            go, merge_dist=0.0005, recalc_normals=True,
            delete_faces_pred=lambda f: f.calc_center_median().y > 1.15 or f.calc_center_median().y < -1.2,
        )
        print(f"  Removed {removed} opaque headlight/taillight lens cover faces from car_glass")

    for role in ("car_body", "car_tires", "car_rims"):
        for obj in buckets[role]:
            clean_weld_and_normals(obj, merge_dist=0.0005, recalc_normals=True)

    new_hl_ribbons: list[bpy.types.Object] = []
    for ho in buckets["car_headlights"]:
        if ho.name.lower() == "leds":
            removed = clean_weld_and_normals(
                ho, merge_dist=0.0005, recalc_normals=True, delete_faces_pred=lambda f: f.calc_center_median().y <= 1.2
            )
            print(f"  Removed {removed} non-headlight faces from leds")
            for side_sign in (-1.0, 1.0):
                rib = _build_smooth_drl_ribbon(ho, side_sign)
                if rib is not None:
                    new_hl_ribbons.append(rib)
            for v in ho.data.vertices:
                v.co.y += 0.003
            ho.data.update()
        else:
            clean_weld_and_normals(ho, merge_dist=0.0005, recalc_normals=True)
    buckets["car_headlights"].extend(new_hl_ribbons)

    _prep_taillights(buckets)
    buckets["car_trim"] = _prep_trim_buckets(buckets["car_trim"])
    role_mats = _build_role_materials()

    joined_all = []
    for role, b_objs in buckets.items():
        if not b_objs:
            raise RuntimeError(f"Ferrari normalization produced empty bucket '{role}'")
        joined = join_and_assign(b_objs, role, role_mats[role])
        if role != "car_trim":
            decimate_object(joined, TARGET_BUDGETS[role], preserve_sharp=(role == "car_body"), sharp_angle_deg=38.0)
        elif tri_count(joined) > TARGET_BUDGETS["car_trim"]:
            decimate_object(joined, TARGET_BUDGETS["car_trim"], preserve_sharp=False)

        if role == "car_body":
            apply_edge_split(joined, angle_deg=40.0)
            bpy.ops.object.select_all(action="DESELECT")
            joined.select_set(True)
            bpy.context.view_layer.objects.active = joined
            wn = joined.modifiers.new(name="SmoothPanelNormals", type="WEIGHTED_NORMAL")
            wn.mode = "FACE_AREA"
            wn.weight = 50
            wn.thresh = 0.01
            wn.keep_sharp = True
            bpy.ops.object.modifier_apply(modifier=wn.name)
        elif role == "car_headlights":
            for v in joined.data.vertices:
                if v.co.y > 1.78:
                    v.co.y += 0.008
            joined.data.update()
        elif role == "car_trim":
            joined = _finalize_car_trim(joined, role_mats["car_trim"])
        elif role == "car_taillights":
            for v in joined.data.vertices:
                ax = abs(v.co.x)
                if v.co.y < -1.75 and ax > 0.70:
                    t_lat = min(1.0, (ax - 0.70) / 0.16)
                    v.co.x = math.copysign(0.70 + (ax - 0.70) * 0.76, v.co.x)
                    v.co.y += 0.006 * t_lat
                if v.co.y < -1.75 and v.co.z > 0.905:
                    v.co.z = 0.905 + (v.co.z - 0.905) * 0.42
            joined.data.update()

        joined_all.append(joined)
        print(f"  {role}: {tri_count(joined):,} tris")

    drop_unused_images()
    reground_z0(joined_all)
    export_glb(os.path.join(out_dir, "sports_car.glb"))
