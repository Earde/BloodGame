"""Modular Blender 5.3 builder for hero vehicle asset (sports_car.glb)."""

from __future__ import annotations

import json
import math
import os
import re
import struct
import bmesh
import bpy

from lib.blender_utils import (
    SOURCES_DIR, apply_bevel_and_weighted_normals, apply_box_uv, apply_transform_and_unparent,
    bake_ao_cavity_height_vcol, clear_scene, decimate_object, drop_unused_images, export_glb,
    export_lod1_glb, hex_to_linear, join_and_assign, mesh_objs, normalize_root_and_center,
    reground_z0, tri_count, world_bounds,
)
from lib.pbr_materials import (
    apply_edge_split, assign_mat_no_rejoin, clean_weld_and_normals, delete_faces_in_edit,
    make_clearcoat_paint_mat, make_emissive_mat, make_matte_dielectric_mat,
    make_satin_alloy_mat, make_tinted_glass_mat,
)
from slices.vehicle.sports_car_details import (
    build_contoured_wheel_well_liner as _build_contoured_wheel_well_liner,
    build_dual_exhaust_tips as _build_dual_exhaust_tips,
    build_headlight_drl_blade as _build_headlight_drl_blade,
    build_headlight_reflector_bowls as _build_headlight_reflector_bowls,
    build_rear_diffuser_and_header_seams as _build_rear_diffuser_and_header_seams,
    build_rear_license_plate_graphic as _build_rear_license_plate_graphic,
    build_rear_license_plate_panel as _build_rear_license_plate_panel,
    build_taillight_vent_louvers as _build_taillight_vent_louvers,
    build_windshield_header_seal as _build_windshield_header_seal,
    make_license_plate_material as _make_license_plate_material,
    separate_wheel_barrels as _separate_wheel_barrels,
    smooth_car_body_normals as _smooth_car_body_normals,
)
from slices.vehicle.wheel_hardware import (
    build_brake_rotors_and_calipers, build_front_intake_radiator,
    build_taillight_reflector_housing, compute_wheel_hubs, rebuild_flush_taillight_rings,
)

DROP_NAMES = ("carpet", "steering_")

TRIM_SUB_BUDGETS = {
    "grills": 850,
    "chrome": 700,
    "plastic_gray": 700,
    "interior_dark": 600,
    "wipers": 150,
    "metal": 220,
    "leather": 500,
    "carbon_fibre_trim": 150,
    "trim": 120,
    "yellow_trim": 60,
    "taillight_outer_housing_trim": 1400,
}

TARGET_BUDGETS = {
    "car_body": 16500, "car_glass": 1400, "car_tires": 2200, "car_rims": 4400,
    "car_trim": 5200, "car_headlights": 1400, "car_taillights": 1800,
}


def _build_role_materials() -> dict[str, bpy.types.Material]:
    return {
        "car_body": make_clearcoat_paint_mat("mat_car_body", hex_to_linear("#c8ccd2"), 0.30, 0.12, coat_weight=1.0, coat_roughness=0.10),
        "car_glass": make_tinted_glass_mat("mat_car_glass", hex_to_linear("#141e2a"), 0.06, 0.0, ior=1.52, alpha=0.86, specular_ior_level=0.75),
        "car_tires": make_matte_dielectric_mat("mat_car_tires", hex_to_linear("#2a2e36"), 0.95, 0.0),
        "car_rims": make_satin_alloy_mat("mat_car_rims", (0.48, 0.52, 0.58, 1.0), 0.24, 0.92),
        "car_trim": make_matte_dielectric_mat("mat_car_trim", hex_to_linear("#262a32"), 0.74, 0.04),
        "car_headlights": make_emissive_mat("mat_car_headlights", (1.0, 0.95, 0.84, 1.0), 0.08, (1.0, 0.93, 0.78, 1.0), 4.8),
        "car_taillights": make_emissive_mat("mat_car_taillights", (0.28, 0.002, 0.002, 1.0), 0.30, (1.0, 0.003, 0.003, 1.0), 4.2),
    }

def _extract_drl_spine(src_obj: bpy.types.Object, side_sign: float) -> list:
    pts = sorted((v.co.copy() for v in src_obj.data.vertices if v.co.y > 1.2 and (v.co.x * side_sign) > 0.0), key=lambda p: p.y)
    if len(pts) < 6:
        return []
    y0, span, bins = pts[0].y, max(1e-5, pts[-1].y - pts[0].y), 14
    out = []
    for i in range(bins):
        lo, hi = y0 + span * (i / bins), y0 + span * ((i + 1) / bins) + (1e-4 if i == bins - 1 else 0.0)
        grp = [p for p in pts if lo <= p.y < hi]
        if grp:
            out.append(sum(grp, start=pts[0] * 0.0) / len(grp))
    return out

def _orient_hl_reflector_outward(obj: bpy.types.Object) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    flipped = [f for f in bm.faces if f.normal.dot((math.copysign(0.35, f.calc_center_median().x), 0.85, 0.45)) < -0.08]
    if len(flipped) > len(bm.faces) * 0.45:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

def _separate_selected_faces(obj: bpy.types.Object, pred, new_name: str) -> list[bpy.types.Object]:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    victims = [f for f in bmesh.from_edit_mesh(obj.data).faces if pred(f)]
    if not victims:
        bpy.ops.object.mode_set(mode="OBJECT")
        return []
    bpy.ops.mesh.select_all(action="DESELECT")
    for f in victims:
        f.select = True
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = [o for o in bpy.context.selected_objects if o != obj]
    for o in out:
        o.name = new_name
    return out

def _separate_hl_reflectors(trim_objs: list[bpy.types.Object]) -> list[bpy.types.Object]:
    """Pull internal headlight bucket/reflector meshes out of car_trim so they render bright chrome."""
    reflectors: list[bpy.types.Object] = []
    preds = {
        "plastic_gray": lambda f: 0.57 < abs(f.calc_center_median().x) < 0.85 and f.calc_center_median().y > 1.42 and 0.53 < f.calc_center_median().z < 0.80,
        "metal": lambda f: abs(f.calc_center_median().x) > 0.70 and f.calc_center_median().y > 1.44 and 0.60 < f.calc_center_median().z < 0.79,
        "chrome": lambda f: 0.60 < abs(f.calc_center_median().x) < 0.75 and f.calc_center_median().y > 1.78 and 0.55 < f.calc_center_median().z < 0.67,
    }
    for tr in trim_objs:
        nl = tr.name.lower()
        pred = preds.get(nl)
        if pred is None:
            continue
        for sel_o in _separate_selected_faces(tr, pred, f"hl_reflector_{nl}"):
            clean_weld_and_normals(sel_o, merge_dist=0.0005, recalc_normals=True)
            decimate_object(sel_o, 900 if nl == "plastic_gray" else 220, preserve_sharp=False)
            _orient_hl_reflector_outward(sel_o)
            reflectors.append(sel_o)
    return reflectors

def _projector_specs(hl_objs: list[bpy.types.Object]) -> list[tuple[float, float, float, float]]:
    specs: list[tuple[float, float, float, float]] = []
    for o in hl_objs:
        if o.name.lower() != "lights":
            continue
        for sx in (-1.0, 1.0):
            pts = [v.co for v in o.data.vertices if (v.co.x * sx) > 0.0 and v.co.y > 1.5]
            if len(pts) >= 6:
                xs, zs = [p.x for p in pts], [p.z for p in pts]
                r = max(0.028, ((max(xs) - min(xs)) + (max(zs) - min(zs))) * 0.25)
                specs.append(((min(xs) + max(xs)) * 0.5, max(p.y for p in pts), (min(zs) + max(zs)) * 0.5, r))
    return specs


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
    decimate_object(il, 750, preserve_sharp=True, sharp_angle_deg=42.0)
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


def _prep_taillights(buckets: dict[str, list[bpy.types.Object]]) -> None:
    for tlo in list(buckets["car_taillights"]):
        nl = tlo.name.lower()
        if nl == "brakes":
            clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True, delete_faces_pred=lambda f: f.calc_center_median().y > -1.97)
        elif nl != "lights_red":
            clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True)
        else:
            clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True, delete_faces_pred=lambda f: f.calc_center_median().y > -1.0)
            buckets["car_trim"].extend(_separate_selected_faces(tlo, lambda f: f.calc_center_median().z < 0.65, "rear_lower_reflectors_trim"))
            # Move outer swept-back teardrop bezel shell to dark car_trim (zero glowing red fender wing).
            buckets["car_trim"].extend(_separate_selected_faces(tlo, lambda f: abs(f.calc_center_median().x) >= 0.30, "taillight_outer_housing_trim"))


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
            if nl == "interior_dark":
                delete_faces_in_edit(
                    tr,
                    lambda f: (
                        (0.56 < abs(f.calc_center_median().x) < 0.80 and f.calc_center_median().y > 1.835 and 0.54 < f.calc_center_median().z < 0.68)
                        or any(0.56 < abs(v.co.x) < 0.80 and v.co.y > 1.855 and 0.55 < v.co.z < 0.67 for v in f.verts)
                    ),
                )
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
    joined: bpy.types.Object,
    trim_mat: bpy.types.Material,
    hubs: list,
    extra_objs: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    n_flaps = delete_faces_in_edit(
        joined,
        lambda f: 0.50 < abs(f.calc_center_median().x) < 0.70 and -0.64 < f.calc_center_median().y < -0.43 and f.calc_center_median().z > 1.03,
    )
    if n_flaps:
        print(f"  Removed {n_flaps} stray vertical flap faces behind seats from car_trim")
    liners = [
        _build_contoured_wheel_well_liner(
            f"wheel_well_{h.label.lower()}",
            h.side_sign,
            h.center_y,
            h.center_z,
            is_front=h.is_front,
            x_in=0.54,
            segs=14,
        )
        for h in hubs
    ]
    extra_trim = [
        build_front_intake_radiator(),
        *liners,
        _build_rear_diffuser_and_header_seams(),
        _build_rear_license_plate_panel(),
        _build_taillight_vent_louvers(),
        _build_windshield_header_seal(),
    ]
    if extra_objs:
        extra_trim.extend(extra_objs)
    return _merge_extras_into(joined, extra_trim, trim_mat, "car_trim")


def _strip_lod1_dup_suffixes(glb_path: str) -> None:
    """Restore base mesh/node names stripped of Blender's .001 duplicate suffix in LOD1 GLB."""
    with open(glb_path, "rb") as fp:
        data = fp.read()
    magic, version, _total = struct.unpack_from("<III", data, 0)
    json_len, json_type = struct.unpack_from("<II", data, 12)
    assert magic == 0x46546C67 and json_type == 0x4E4F534A
    doc = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    for key in ("meshes", "nodes"):
        for item in doc.get(key, ()):
            if isinstance(item.get("name"), str):
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    raw = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(raw) % 4)) % 4
    raw += b" " * pad
    tail = data[20 + json_len :]
    header = struct.pack("<III", magic, version, 20 + len(raw) + len(tail))
    with open(glb_path, "wb") as fp:
        fp.write(header + struct.pack("<II", len(raw), json_type) + raw + tail)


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
    wheel_barrels = _separate_wheel_barrels(buckets["car_rims"], target_tris=320)
    body_hipoly_ref = buckets["car_body"][0].copy()
    body_hipoly_ref.data = buckets["car_body"][0].data.copy()
    bpy.context.scene.collection.objects.link(body_hipoly_ref)
    for p in body_hipoly_ref.data.polygons:
        p.use_smooth = True

    hl_drl_blades: list[bpy.types.Object] = []
    drl_spines: dict[float, list] = {}
    kept_hl: list[bpy.types.Object] = []
    for ho in buckets["car_headlights"]:
        if ho.name.lower() == "leds":
            clean_weld_and_normals(
                ho, merge_dist=0.0005, recalc_normals=True, delete_faces_pred=lambda f: f.calc_center_median().y <= 1.2
            )
            for side_sign in (-1.0, 1.0):
                sp = _extract_drl_spine(ho, side_sign)
                if sp:
                    drl_spines[side_sign] = sp
                    blade = _build_headlight_drl_blade(sp, side_sign)
                    if blade is not None:
                        hl_drl_blades.append(blade)
            # Remove disconnected floating LED dots now replaced by smooth continuous DRL blades.
            bpy.data.objects.remove(ho, do_unlink=True)
        else:
            clean_weld_and_normals(ho, merge_dist=0.0005, recalc_normals=True)
            kept_hl.append(ho)
    proj_specs = _projector_specs(kept_hl)
    buckets["car_headlights"] = kept_hl + hl_drl_blades

    _prep_taillights(buckets)
    hl_reflectors = _separate_hl_reflectors(buckets["car_trim"])
    buckets["car_trim"] = _prep_trim_buckets(buckets["car_trim"])
    role_mats = _build_role_materials()

    joined_map: dict[str, bpy.types.Object] = {}
    for role, b_objs in buckets.items():
        if not b_objs:
            raise RuntimeError(f"Ferrari normalization produced empty bucket '{role}'")
        joined = join_and_assign(b_objs, role, role_mats[role])
        if role != "car_trim" and role != "car_taillights":
            decimate_object(
                joined,
                TARGET_BUDGETS[role],
                preserve_sharp=(role == "car_body"),
                sharp_angle_deg=34.0 if role == "car_body" else 38.0,
            )
        elif role == "car_trim" and tri_count(joined) > TARGET_BUDGETS["car_trim"]:
            decimate_object(joined, TARGET_BUDGETS["car_trim"], preserve_sharp=False)

        if role == "car_body":
            _smooth_car_body_normals(joined, body_hipoly_ref)
            bpy.data.objects.remove(body_hipoly_ref, do_unlink=True)
        elif role == "car_rims":
            apply_edge_split(joined, angle_deg=54.0)
            apply_bevel_and_weighted_normals(joined, width=0.0, weight=65)
        elif role == "car_headlights":
            for v in joined.data.vertices:
                if v.co.y > 1.78:
                    v.co.y += 0.008
            joined.data.update()
        joined_map[role] = joined

    # Compute exact wheel hub centers once for both contoured wheel-well liners and brake hardware.
    hubs = compute_wheel_hubs(joined_map["car_tires"], joined_map["car_rims"])

    # Build solid recessed taillight reflector cups BEFORE replacing rings, then flush LED rings.
    tl_housing = build_taillight_reflector_housing(joined_map["car_taillights"])
    joined_map["car_taillights"], _ = rebuild_flush_taillight_rings(joined_map["car_taillights"])
    tl_extras = [tl_housing, *wheel_barrels] + ([apillar_trim] if apillar_trim is not None else [])
    joined_map["car_trim"] = _finalize_car_trim(joined_map["car_trim"], role_mats["car_trim"], hubs, tl_extras)
    apply_edge_split(joined_map["car_trim"], angle_deg=38.0)
    apply_bevel_and_weighted_normals(joined_map["car_trim"], width=0.0, weight=65)
    joined_map["car_plate"] = _build_rear_license_plate_graphic(_make_license_plate_material())

    # Merge bright chrome headlight reflector bowls, ventilated rotors, and exhaust tips into car_rims.
    rotors_obj, calipers_obj = build_brake_rotors_and_calipers(hubs)
    exhaust_obj = _build_dual_exhaust_tips()
    hl_bowls = _build_headlight_reflector_bowls(proj_specs, drl_spines)
    apply_edge_split(calipers_obj, angle_deg=42.0)
    apply_edge_split(exhaust_obj, angle_deg=42.0)
    rim_extras = [rotors_obj, exhaust_obj, hl_bowls, *hl_reflectors]
    joined_map["car_rims"] = _merge_extras_into(joined_map["car_rims"], rim_extras, role_mats["car_rims"], "car_rims")
    joined_map["car_body"] = _merge_extras_into(joined_map["car_body"], [calipers_obj], role_mats["car_body"], "car_body")

    for uv_role in ("car_body", "car_glass", "car_headlights", "car_taillights", "car_tires"):
        uv_obj = joined_map[uv_role]
        bm = bmesh.new()
        bm.from_mesh(uv_obj.data)
        apply_box_uv(bm, scale=0.5)
        bm.to_mesh(uv_obj.data)
        bm.free()
        uv_obj.data.update()

    for bake_role in ("car_body", "car_trim", "car_rims"):
        bake_ao_cavity_height_vcol(joined_map[bake_role], samples=12, attr_name="Col", distance=1.2)

    for role, obj in joined_map.items():
        print(f"  {role}: {tri_count(obj):,} tris")

    drop_unused_images()
    reground_z0(list(joined_map.values()))
    out_path = os.path.join(out_dir, "sports_car.glb")
    export_glb(out_path, export_vertex_color="ACTIVE")
    lod1_path = export_lod1_glb(out_path, ratio=0.225, min_tris=120)
    if lod1_path and os.path.exists(lod1_path):
        _strip_lod1_dup_suffixes(lod1_path)
