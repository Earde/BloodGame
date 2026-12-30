"""Modular Blender 5.3 builder for hero vehicle asset (sports_car.glb)."""

from __future__ import annotations

import math
import os
import bpy
import bmesh

from blender_utils import (
    SOURCES_DIR,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    drop_unused_images,
    export_glb,
    join_and_assign,
    make_pbr_mat,
    mesh_objs,
    normalize_root_and_center,
    reground_z0,
    tri_count,
    world_bounds,
)


def _clean_weld_and_normals(
    obj: bpy.types.Object,
    merge_dist: float = 0.0005,
    recalc_normals: bool = True,
    clear_custom_normals: bool = True,
    delete_faces_pred=None,
) -> int:
    """Weld split Draco vertices, optionally filter faces, and fix stale/flipped normals."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    if clear_custom_normals and obj.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()

    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(obj.data)

    removed = 0
    if delete_faces_pred is not None:
        to_del = [f for f in bm.faces if delete_faces_pred(f)]
        if to_del:
            removed = len(to_del)
            bmesh.ops.delete(bm, geom=to_del, context="FACES")

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge_dist)
    degen = [f for f in bm.faces if f.calc_area() < 1e-8]
    if degen:
        bmesh.ops.delete(bm, geom=degen, context="FACES")
    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bmesh.update_edit_mesh(obj.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.update()
    return removed


def _apply_edge_split(obj: bpy.types.Object, angle_deg: float = 40.0) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    es = obj.modifiers.new(name="CrispCreases", type="EDGE_SPLIT")
    es.split_angle = math.radians(angle_deg)
    es.use_edge_angle = True
    es.use_edge_sharp = True
    bpy.ops.object.modifier_apply(modifier=es.name)


def _build_smooth_drl_ribbon(src_obj: bpy.types.Object, side_sign: float) -> bpy.types.Object | None:
    """Build a continuous sleek emissive DRL strip tracing one side's LED beads (eliminates pixelated stippling)."""
    pts = [v.co.copy() for v in src_obj.data.vertices if v.co.y > 1.2 and (v.co.x * side_sign) > 0.0]
    if len(pts) < 6:
        return None
    # Bin along Y into evenly spaced slices and average centroids to form a smooth spine.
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
            # Nudge slightly forward/outward so the smooth ribbon envelopes the stippled beads cleanly.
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
    """Build a recessed matte-charcoal curved radiator wall + subtle grille vanes behind the front intake mouth."""
    bm = bmesh.new()
    n_x = 12
    x_max = 0.80
    z_bot = 0.195
    z_top = 0.455
    y_back = 1.72

    def _y_front(x: float) -> float:
        t = x / x_max
        return 2.09 - 0.21 * (t * t)

    # Solid curved radiator housing box (prevents bright ground/sky from ever shining through the nose).
    front_bot = []
    front_top = []
    back_bot = []
    back_top = []
    for i in range(n_x + 1):
        u = i / float(n_x)
        x = -x_max + 2.0 * x_max * u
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

    # Two crisp horizontal grille louver blades recessed just ahead of the radiator wall
    for z_slat in (0.285, 0.355):
        h = 0.011
        y_off = 0.028
        for i in range(n_x):
            x0 = -x_max + 2.0 * x_max * (i / float(n_x))
            x1 = -x_max + 2.0 * x_max * ((i + 1) / float(n_x))
            y0b, y1b = _y_front(x0), _y_front(x1)
            y0f, y1f = y0b + y_off, y1b + y_off
            v00 = bm.verts.new((x0, y0b, z_slat - h))
            v10 = bm.verts.new((x1, y1b, z_slat - h))
            v11 = bm.verts.new((x1, y1b, z_slat + h))
            v01 = bm.verts.new((x0, y0b, z_slat + h))
            w00 = bm.verts.new((x0, y0f, z_slat - h))
            w10 = bm.verts.new((x1, y1f, z_slat - h))
            w11 = bm.verts.new((x1, y1f, z_slat + h))
            w01 = bm.verts.new((x0, y0f, z_slat + h))
            bm.faces.new((w00, w10, w11, w01))
            bm.faces.new((v01, v11, w11, w01))
            bm.faces.new((w00, w10, v10, v00))

    # Subtle vertical center aero divider inside the intake
    cx_w = 0.016
    y_cf = _y_front(0.0) + 0.032
    y_cb = _y_front(0.0)
    bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=(
            mathutils_matrix_box((0.0, (y_cf + y_cb) * 0.5, (z_bot + z_top) * 0.5), (cx_w, y_cf - y_cb, z_top - z_bot))
        ),
    )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("front_intake_radiator")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("front_intake_radiator", me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mathutils_matrix_box(center: tuple[float, float, float], size: tuple[float, float, float]):
    from mathutils import Matrix
    return (
        Matrix.Translation(center)
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )


def _build_wheel_well_liner(name: str, side_sign: float, cy: float, cz: float, radius: float, x_in: float, x_out: float, segs: int = 16) -> bpy.types.Object:
    """Build a dark matte closed inner wheel-well backing arch so side views never show hollow sky/road gaps."""
    bm = bmesh.new()
    ang_start = math.radians(-18.0)
    ang_end = math.radians(198.0)
    x0 = side_sign * x_in
    x1 = side_sign * x_out

    ring_in = []
    ring_out = []
    for i in range(segs + 1):
        a = ang_start + (ang_end - ang_start) * (i / float(segs))
        y = cy + math.cos(a) * radius
        z = max(0.20, cz + math.sin(a) * radius)
        ring_in.append(bm.verts.new((x0, y, z)))
        ring_out.append(bm.verts.new((x1, y, z)))

    # Curved arch barrel (visible both from wheel-level and oblique low 3/4 angles)
    for i in range(segs):
        bm.faces.new((ring_in[i], ring_out[i], ring_out[i + 1], ring_in[i + 1]))

    # Solid inboard closing bulkhead disk so horizontal side views never see straight through the chassis
    hub_in = bm.verts.new((x0, cy, 0.22))
    for i in range(segs):
        bm.faces.new((hub_in, ring_in[i], ring_in[i + 1]))

    # Flip double-check via solid outward recalc (arch normals should also shade cleanly inward from wheel side)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Also duplicate the arch faces flipped so backface culling NEVER hides the wheel-well interior liner
    arch_faces = [f for f in bm.faces if hub_in not in f.verts]
    ret = bmesh.ops.duplicate(bm, geom=arch_faces)
    dup_faces = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMFace)]
    bmesh.ops.reverse_faces(bm, faces=dup_faces)

    # Duplicate the inboard disk flipped as well so it's visible from inside the wheel arch regardless of winding
    disk_faces = [f for f in bm.faces if hub_in in f.verts]
    ret_d = bmesh.ops.duplicate(bm, geom=disk_faces)
    dup_disk = [g for g in ret_d["geom"] if isinstance(g, bmesh.types.BMFace)]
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


def _assign_mat_no_rejoin(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def build_sports_car(out_dir: str) -> None:
    print("\n--- Building sports_car.glb (Ferrari 458 Spider) ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "ferrari.glb")
    bpy.ops.import_scene.gltf(filepath=src)

    # Drop tiny unseen interior/steering clutter to hit crisp instanced budgets.
    drop_names = ("carpet", "steering_", "interior_light")
    for o in list(mesh_objs()):
        nl = o.name.lower()
        if any(k in nl for k in drop_names):
            bpy.data.objects.remove(o, do_unlink=True)

    # Check forward axis: headlights ('lights') sit toward front, 'lights_red' toward rear.
    objs = mesh_objs()
    apply_transform_and_unparent(objs)
    lights_obj = bpy.data.objects.get("lights")
    red_obj = bpy.data.objects.get("lights_red")
    rot_z = 0.0
    if lights_obj and red_obj:
        lmin, lmax = world_bounds([lights_obj])
        rmin, rmax = world_bounds([red_obj])
        ly = (lmin[1] + lmax[1]) * 0.5
        ry = (rmin[1] + rmax[1]) * 0.5
        # Headlights must face Blender +Y (maps to glTF -Z forward!).
        if ly < ry:
            rot_z = math.pi
        print(f"  Ferrari axis check: lights_y={ly:.3f} red_y={ry:.3f} -> rot_z={rot_z:.2f}")

    normalize_root_and_center(objs, rot_z_rad=rot_z, target_axis=1, target_size=4.52)

    buckets: dict[str, list[bpy.types.Object]] = {
        "car_body": [],
        "car_glass": [],
        "car_tires": [],
        "car_rims": [],
        "car_trim": [],
        "car_headlights": [],
        "car_taillights": [],
    }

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
        elif nl == "lights_red" or nl == "brakes":
            buckets["car_taillights"].append(o)
        else:
            buckets["car_trim"].append(o)

    # Pre-weld Draco split vertices and clear stale custom normals on every mesh
    # BEFORE decimation to prevent cracks, pinched normals, and z-fighting.
    for go in buckets["car_glass"]:
        # Remove opaque headlight covers (y > 1.15) AND rear taillight covers (y < -1.2)
        # while keeping the windshield and rear cabin window 100% intact.
        removed = _clean_weld_and_normals(
            go,
            merge_dist=0.0005,
            recalc_normals=True,
            delete_faces_pred=lambda f: (
                f.calc_center_median().y > 1.15 or f.calc_center_median().y < -1.2
            ),
        )
        print(f"  Removed {removed} opaque headlight/taillight lens cover faces from car_glass")

    for bo in buckets["car_body"]:
        _clean_weld_and_normals(bo, merge_dist=0.0005, recalc_normals=True)

    for to in buckets["car_tires"]:
        _clean_weld_and_normals(to, merge_dist=0.0005, recalc_normals=True)

    for ro in buckets["car_rims"]:
        _clean_weld_and_normals(ro, merge_dist=0.0005, recalc_normals=True)

    new_hl_ribbons: list[bpy.types.Object] = []
    for ho in buckets["car_headlights"]:
        nl = ho.name.lower()
        if nl == "leds":
            # Keep only front headlight DRL LEDs (y > 1.2); drop side mirror LEDs.
            removed = _clean_weld_and_normals(
                ho,
                merge_dist=0.0005,
                recalc_normals=True,
                delete_faces_pred=lambda f: f.calc_center_median().y <= 1.2,
            )
            print(f"  Removed {removed} non-headlight faces from leds")
            # Build continuous smooth DRL ribbons along left/right curves so DRLs never stipple into dots.
            for side_sign in (-1.0, 1.0):
                rib = _build_smooth_drl_ribbon(ho, side_sign)
                if rib is not None:
                    new_hl_ribbons.append(rib)
            # Slightly thicken remaining LED beads to merge softly into the ribbon.
            for v in ho.data.vertices:
                v.co.y += 0.003
            ho.data.update()
        else:
            _clean_weld_and_normals(ho, merge_dist=0.0005, recalc_normals=True)
    buckets["car_headlights"].extend(new_hl_ribbons)

    for tlo in buckets["car_taillights"]:
        nl = tlo.name.lower()
        if nl == "lights_red":
            # Drop stray interior red LED faces (y > -1.0) so budget focuses on rear taillights.
            removed = _clean_weld_and_normals(
                tlo,
                merge_dist=0.0005,
                recalc_normals=True,
                delete_faces_pred=lambda f: f.calc_center_median().y > -1.0,
            )
            print(f"  Removed {removed} stray interior faces from lights_red")
            # Separate low rear bumper/diffuser reflector triangles (z < 0.65; real taillights sit at z=0.79..0.96)
            # and move them into car_trim so they don't glow bright orange/red next to the exhausts.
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
        else:
            _clean_weld_and_normals(tlo, merge_dist=0.0005, recalc_normals=True)

    # Smart per-part decimation for car_trim so exterior grilles, diffuser, and chrome
    # stay razor-sharp instead of being crushed by 40k tris of interior leather/brake discs.
    trim_sub_budgets = {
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
    trim_kept: list[bpy.types.Object] = []
    for tr in buckets["car_trim"]:
        nl = tr.name.lower()
        if nl.startswith("brake"):
            # Brake discs behind rims: smooth circular silhouette so hubs never look hollow.
            _clean_weld_and_normals(tr, merge_dist=0.0005, recalc_normals=True)
            decimate_object(tr, 120, preserve_sharp=False)
            trim_kept.append(tr)
            continue
        if nl.startswith("centre"):
            _clean_weld_and_normals(tr, merge_dist=0.0005, recalc_normals=True)
            trim_kept.append(tr)
            continue
        _clean_weld_and_normals(tr, merge_dist=0.0005, recalc_normals=True)
        b_target = trim_sub_budgets.get(nl, 180)
        decimate_object(tr, b_target, preserve_sharp=(nl == "grills"), sharp_angle_deg=42.0)
        if nl in ("interior_dark", "plastic_gray"):
            # Remove any stray decimated face that bridges across the front headlight lens
            # opening so both projector domes and DRLs stay 100% unobstructed.
            bpy.ops.object.select_all(action="DESELECT")
            tr.select_set(True)
            bpy.context.view_layer.objects.active = tr
            bpy.ops.object.mode_set(mode="EDIT")
            bm = bmesh.from_edit_mesh(tr.data)
            bridged = []
            for f in bm.faces:
                c = f.calc_center_median()
                if 0.56 < abs(c.x) < 0.80 and c.y > 1.835 and 0.54 < c.z < 0.68:
                    bridged.append(f)
                elif any(
                    0.56 < abs(v.co.x) < 0.80 and v.co.y > 1.855 and 0.55 < v.co.z < 0.67
                    for v in f.verts
                ):
                    bridged.append(f)
            if bridged:
                bmesh.ops.delete(bm, geom=bridged, context="FACES")
                print(f"  Removed {len(bridged)} headlight-blocking faces from {nl}")
            bmesh.update_edit_mesh(tr.data)
            bpy.ops.object.mode_set(mode="OBJECT")
        trim_kept.append(tr)
    buckets["car_trim"] = trim_kept

    role_mats = {
        "car_body": make_pbr_mat("mat_car_body", (1.0, 1.0, 1.0, 1.0), 0.20, 0.32),
        "car_glass": make_pbr_mat("mat_car_glass", (0.04, 0.08, 0.14, 0.54), 0.04, 0.28),
        # Softer charcoal rubber (avoids pure-black crush in side/rear shadows).
        "car_tires": make_pbr_mat("mat_car_tires", (0.015, 0.017, 0.022, 1.0), 0.88, 0.0),
        # Satin silver alloy rims (prevents blown-out white clipping in side profile).
        "car_rims": make_pbr_mat("mat_car_rims", (0.52, 0.56, 0.62, 1.0), 0.28, 0.86),
        # Deep matte charcoal-black grille, diffuser, and trim.
        "car_trim": make_pbr_mat("mat_car_trim", (0.018, 0.020, 0.024, 1.0), 0.78, 0.18),
        "car_headlights": make_pbr_mat(
            "mat_car_headlights",
            (1.0, 0.94, 0.80, 1.0),
            0.10,
            0.0,
            (1.0, 0.92, 0.76, 1.0),
            3.2,
        ),
        # Deep crimson ruby-red LED rings: low diffuse base + pure crimson emission resists
        # ACES Filmic salmon/pink desaturation under direct golden-hour sunlight.
        "car_taillights": make_pbr_mat(
            "mat_car_taillights",
            (0.28, 0.002, 0.002, 1.0),
            0.30,
            0.0,
            (1.0, 0.003, 0.003, 1.0),
            1.6,
        ),
    }

    target_budgets = {
        "car_body": 14300,
        "car_glass": 1400,
        "car_tires": 1800,
        "car_rims": 3000,
        "car_trim": 6000,
        "car_headlights": 1100,
        "car_taillights": 1800,
    }

    joined_all = []
    for role, b_objs in buckets.items():
        if not b_objs:
            raise RuntimeError(f"Ferrari normalization produced empty bucket '{role}'")
        joined = join_and_assign(b_objs, role, role_mats[role])
        if role != "car_trim":
            decimate_object(
                joined,
                target_budgets[role],
                preserve_sharp=(role == "car_body"),
                sharp_angle_deg=38.0,
            )
        elif tri_count(joined) > target_budgets["car_trim"]:
            decimate_object(joined, target_budgets["car_trim"], preserve_sharp=False)

        if role == "car_body":
            _apply_edge_split(joined, angle_deg=40.0)
        elif role == "car_headlights":
            # Shift projector domes slightly forward within the open headlight pocket
            # (still well behind the removed glass lens plane) so they read clearly.
            for v in joined.data.vertices:
                if v.co.y > 1.78:
                    v.co.y += 0.008
            joined.data.update()
        elif role == "car_trim":
            # Remove stray thin decimated vertical flap triangles behind the seats/roll-hoop
            # (leaving symmetric roll-hoop buttresses in car_body and headrests at |x|<0.46 untouched).
            bpy.ops.object.select_all(action="DESELECT")
            joined.select_set(True)
            bpy.context.view_layer.objects.active = joined
            bpy.ops.object.mode_set(mode="EDIT")
            bm = bmesh.from_edit_mesh(joined.data)
            stray_flaps = [
                f
                for f in bm.faces
                if 0.50 < abs(f.calc_center_median().x) < 0.70
                and -0.64 < f.calc_center_median().y < -0.43
                and f.calc_center_median().z > 1.03
            ]
            if stray_flaps:
                bmesh.ops.delete(bm, geom=stray_flaps, context="FACES")
                print(f"  Removed {len(stray_flaps)} stray vertical flap faces behind seats from car_trim")
            bmesh.update_edit_mesh(joined.data)
            bpy.ops.object.mode_set(mode="OBJECT")

            # Add recessed matte-charcoal front intake radiator + louvers and both rear inner wheel-well liners
            # AFTER decimation so they stay crisp and watertight without altering exterior trim density.
            extra_trim = [
                _build_front_intake_radiator(),
                _build_wheel_well_liner("wheel_well_rl", -1.0, -1.490, 0.357, 0.398, 0.56, 0.902, segs=14),
                _build_wheel_well_liner("wheel_well_rr", +1.0, -1.491, 0.357, 0.398, 0.56, 0.902, segs=14),
            ]
            for eo in extra_trim:
                eo.data.materials.clear()
                eo.data.materials.append(role_mats["car_trim"])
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
        elif role == "car_taillights":
            # Tuck lateral & upper taillight housing overhang cleanly inside the rear quarter panel
            # so zero red tab pokes sideways or above the body lip in side profile, while keeping
            # the glowing rear circular LED rings clearly visible from behind.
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
