"""Modular Blender 5.3 builder for hero vehicle asset (sports_car.glb)."""

from __future__ import annotations

import math
import os
import bmesh
import bpy
import mathutils

from lib.blender_utils import (
    SOURCES_DIR,
    apply_bevel_and_weighted_normals,
    apply_transform_and_unparent,
    bake_ao_cavity_height_vcol,
    clear_scene,
    decimate_object,
    drop_unused_images,
    export_glb,
    hex_to_linear,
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
from slices.vehicle.wheel_hardware import (
    build_brake_rotors_and_calipers,
    build_front_intake_radiator,
    build_taillight_reflector_housing,
    build_wheel_well_liner,
    compute_wheel_hubs,
    rebuild_flush_taillight_rings,
)

DROP_NAMES = ("carpet", "steering_")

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
    "taillight_outer_housing_trim": 1400,
}

TARGET_BUDGETS = {
    "car_body": 14300,
    "car_glass": 1400,
    "car_tires": 1800,
    "car_rims": 3000,
    "car_trim": 6800,
    "car_headlights": 1100,
    "car_taillights": 1800,
}


def _build_role_materials() -> dict[str, bpy.types.Material]:
    return {
        "car_body": make_clearcoat_paint_mat("mat_car_body", hex_to_linear("#c8ccd2"), 0.20, 0.30, coat_weight=1.0, coat_roughness=0.06),
        "car_glass": make_tinted_glass_mat("mat_car_glass", hex_to_linear("#141e2a"), 0.06, 0.0, ior=1.52, alpha=0.86, specular_ior_level=0.75),
        "car_tires": make_matte_dielectric_mat("mat_car_tires", hex_to_linear("#2c3038"), 0.80, 0.0),
        "car_rims": make_satin_alloy_mat("mat_car_rims", (0.58, 0.62, 0.68, 1.0), 0.24, 0.90),
        "car_trim": make_matte_dielectric_mat("mat_car_trim", hex_to_linear("#2c313a"), 0.74, 0.14),
        "car_headlights": make_emissive_mat("mat_car_headlights", (1.0, 0.94, 0.80, 1.0), 0.10, (1.0, 0.92, 0.76, 1.0), 3.2),
        "car_taillights": make_emissive_mat("mat_car_taillights", (0.28, 0.002, 0.002, 1.0), 0.30, (1.0, 0.003, 0.003, 1.0), 1.6),
    }


def _link_bm(name: str, bm: bmesh.types.BMesh, smooth: bool = False) -> bpy.types.Object:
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


def _build_rear_diffuser_and_header_seams() -> bpy.types.Object:
    """Seal rear diffuser backing plate, lower fins, and windshield-header interior seam."""
    bm = bmesh.new()
    boxes = [
        ((0.0, -2.075, 0.360), (1.38, 0.055, 0.205)),   # Rear diffuser recessed backing plate
        ((-0.40, -2.125, 0.310), (0.018, 0.11, 0.11)),  # Left diffuser strake
        ((0.40, -2.125, 0.310), (0.018, 0.11, 0.11)),   # Right diffuser strake
        ((0.0, 0.295, 1.148), (1.14, 0.048, 0.022)),    # Windshield header gasket backing
    ]
    for center, size in boxes:
        xf = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    return _link_bm("rear_diffuser_and_header_seams", bm, smooth=False)


def _build_dual_exhaust_tips() -> bpy.types.Object:
    """Build crisp hollow dual chrome exhaust tips seated inside the rear diffuser aperture."""
    bm = bmesh.new()
    segs, y_rear, y_front, z_c, r_out, r_in = 18, -2.248, -2.115, 0.398, 0.032, 0.024
    for cx in (-0.056, 0.056):
        ro_b, ro_f, ri_b, ri_f = [], [], [], []
        for i in range(segs):
            a = 2.0 * math.pi * (i / float(segs))
            ca, sa = math.cos(a), math.sin(a)
            ro_b.append(bm.verts.new((cx + ca * r_out, y_rear, z_c + sa * r_out)))
            ro_f.append(bm.verts.new((cx + ca * r_out, y_front, z_c + sa * r_out)))
            ri_b.append(bm.verts.new((cx + ca * r_in, y_rear + 0.005, z_c + sa * r_in)))
            ri_f.append(bm.verts.new((cx + ca * r_in, y_front, z_c + sa * r_in)))
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((ro_b[i], ro_b[j], ro_f[j], ro_f[i]))
            bm.faces.new((ri_f[i], ri_f[j], ri_b[j], ri_b[i]))
            bm.faces.new((ro_b[i], ri_b[i], ri_b[j], ro_b[j]))
        bm.faces.new(ri_f[::-1])
    return _link_bm("dual_exhaust_tips", bm, smooth=True)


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


def _extract_apillar_trim() -> bpy.types.Object | None:
    """Keep only the A-pillar / windshield header backing from interior_light so glass seats cleanly."""
    il = bpy.data.objects.get("interior_light")
    if il is None:
        return None
    clean_weld_and_normals(
        il, merge_dist=0.0005, recalc_normals=True,
        delete_faces_pred=lambda f: not (f.calc_center_median().y > 0.05 and f.calc_center_median().z > 0.88),
    )
    if tri_count(il) == 0:
        bpy.data.objects.remove(il, do_unlink=True)
        return None
    decimate_object(il, 1200, preserve_sharp=True, sharp_angle_deg=42.0)
    print(f"  Preserved A-pillar/header trim from interior_light: {tri_count(il):,} tris")
    return il


def _bucket_meshes() -> dict[str, list[bpy.types.Object]]:
    buckets: dict[str, list[bpy.types.Object]] = {role: [] for role in TARGET_BUDGETS}
    for o in list(mesh_objs()):
        nl = o.name.lower()
        if nl == "interior_light":
            continue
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


def _separate_faces_to_trim(
    obj: bpy.types.Object, pred, new_name: str, buckets: dict[str, list[bpy.types.Object]]
) -> int:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(obj.data)
    victims = [f for f in bm.faces if pred(f)]
    if not victims:
        bpy.ops.object.mode_set(mode="OBJECT")
        return 0
    bpy.ops.mesh.select_all(action="DESELECT")
    for f in victims:
        f.select = True
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    for sel_o in list(bpy.context.selected_objects):
        if sel_o != obj:
            sel_o.name = new_name
            buckets["car_trim"].append(sel_o)
    return len(victims)


def _prep_taillights(buckets: dict[str, list[bpy.types.Object]]) -> None:
    for tlo in list(buckets["car_taillights"]):
        nl = tlo.name.lower()
        if nl == "brakes":
            clean_weld_and_normals(
                tlo, merge_dist=0.0005, recalc_normals=True,
                delete_faces_pred=lambda f: f.calc_center_median().y > -1.97,
            )
            continue
        if nl != "lights_red":
            clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True)
            continue
        removed = clean_weld_and_normals(
            tlo, merge_dist=0.0005, recalc_normals=True,
            delete_faces_pred=lambda f: f.calc_center_median().y > -1.0,
        )
        print(f"  Removed {removed} stray interior faces from lights_red")
        n_low = _separate_faces_to_trim(
            tlo, lambda f: f.calc_center_median().z < 0.65, "rear_lower_reflectors_trim", buckets
        )
        if n_low:
            print(f"  Moved {n_low} low rear reflector faces (z<0.65) from lights_red -> car_trim")
        # Move outer swept-back teardrop bezel shell to dark car_trim (zero glowing red fender wing).
        n_shell = _separate_faces_to_trim(
            tlo, lambda f: abs(f.calc_center_median().x) >= 0.30, "taillight_outer_housing_trim", buckets
        )
        if n_shell:
            print(f"  Moved {n_shell} outer taillight housing faces from lights_red -> car_trim")


def _prep_trim_buckets(trim_objs: list[bpy.types.Object]) -> list[bpy.types.Object]:
    kept: list[bpy.types.Object] = []
    for tr in trim_objs:
        nl = tr.name.lower()
        # Replace low-poly decimated wheel brake stubs with procedural ventilated rotors + calipers.
        if nl == "brake" or nl.startswith("brake."):
            bpy.data.objects.remove(tr, do_unlink=True)
            continue
        clean_weld_and_normals(tr, merge_dist=0.0005, recalc_normals=True)
        if not nl.startswith("centre"):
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


def _merge_extras_into(
    base: bpy.types.Object, extras: list[bpy.types.Object], mat: bpy.types.Material, name: str
) -> bpy.types.Object:
    for eo in extras:
        assign_mat_no_rejoin(eo, mat)
    bpy.ops.object.select_all(action="DESELECT")
    base.select_set(True)
    for eo in extras:
        eo.select_set(True)
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    joined.data.validate(verbose=False)
    joined.data.update()
    return joined


def _finalize_car_trim(
    joined: bpy.types.Object, trim_mat: bpy.types.Material, extra_objs: list[bpy.types.Object] | None = None
) -> bpy.types.Object:
    n_flaps = delete_faces_in_edit(
        joined,
        lambda f: 0.50 < abs(f.calc_center_median().x) < 0.70 and -0.64 < f.calc_center_median().y < -0.43 and f.calc_center_median().z > 1.03,
    )
    if n_flaps:
        print(f"  Removed {n_flaps} stray vertical flap faces behind seats from car_trim")
    extra_trim = [
        build_front_intake_radiator(),
        build_wheel_well_liner("wheel_well_rl", -1.0, -1.490, 0.357, 0.398, 0.56, 0.902, segs=14),
        build_wheel_well_liner("wheel_well_rr", +1.0, -1.491, 0.357, 0.398, 0.56, 0.902, segs=14),
        _build_rear_diffuser_and_header_seams(),
    ]
    if extra_objs:
        extra_trim.extend(extra_objs)
    return _merge_extras_into(joined, extra_trim, trim_mat, "car_trim")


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
    apillar_trim = _extract_apillar_trim()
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

    joined_map: dict[str, bpy.types.Object] = {}
    for role, b_objs in buckets.items():
        if not b_objs:
            raise RuntimeError(f"Ferrari normalization produced empty bucket '{role}'")
        joined = join_and_assign(b_objs, role, role_mats[role])
        if role != "car_trim" and role != "car_taillights":
            decimate_object(joined, TARGET_BUDGETS[role], preserve_sharp=(role == "car_body"), sharp_angle_deg=38.0)
        elif role == "car_trim" and tri_count(joined) > TARGET_BUDGETS["car_trim"]:
            decimate_object(joined, TARGET_BUDGETS["car_trim"], preserve_sharp=False)

        if role == "car_body":
            apply_edge_split(joined, angle_deg=42.0)
            apply_bevel_and_weighted_normals(joined, width=0.0, weight=65)
        elif role == "car_rims":
            apply_edge_split(joined, angle_deg=42.0)
            apply_bevel_and_weighted_normals(joined, width=0.0, weight=65)
        elif role == "car_headlights":
            for v in joined.data.vertices:
                if v.co.y > 1.78:
                    v.co.y += 0.008
            joined.data.update()
        joined_map[role] = joined

    # Build solid recessed taillight reflector cups BEFORE replacing rings, then flush LED rings.
    tl_housing = build_taillight_reflector_housing(joined_map["car_taillights"])
    joined_map["car_taillights"], _ = rebuild_flush_taillight_rings(joined_map["car_taillights"])
    tl_extras = [tl_housing] + ([apillar_trim] if apillar_trim is not None else [])
    joined_map["car_trim"] = _finalize_car_trim(joined_map["car_trim"], role_mats["car_trim"], tl_extras)
    apply_edge_split(joined_map["car_trim"], angle_deg=38.0)
    apply_bevel_and_weighted_normals(joined_map["car_trim"], width=0.0, weight=65)

    # Build ventilated brake rotors + dual exhaust tips (car_rims) and painted calipers (car_body).
    hubs = compute_wheel_hubs(joined_map["car_tires"], joined_map["car_rims"])
    rotors_obj, calipers_obj = build_brake_rotors_and_calipers(hubs)
    exhaust_obj = _build_dual_exhaust_tips()
    apply_edge_split(calipers_obj, angle_deg=42.0)
    apply_edge_split(exhaust_obj, angle_deg=42.0)
    joined_map["car_rims"] = _merge_extras_into(joined_map["car_rims"], [rotors_obj, exhaust_obj], role_mats["car_rims"], "car_rims")
    joined_map["car_body"] = _merge_extras_into(joined_map["car_body"], [calipers_obj], role_mats["car_body"], "car_body")

    for bake_role in ("car_body", "car_trim", "car_rims"):
        bake_ao_cavity_height_vcol(joined_map[bake_role], samples=12, attr_name="Col", distance=1.2)

    for role, obj in joined_map.items():
        print(f"  {role}: {tri_count(obj):,} tris")

    drop_unused_images()
    reground_z0(list(joined_map.values()))
    export_glb(os.path.join(out_dir, "sports_car.glb"), export_vertex_color="ACTIVE")
