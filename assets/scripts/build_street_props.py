"""Modular Blender 5.3 builder for street props (lamp, hydrant, bench)."""

from __future__ import annotations

import math
import os
import bmesh
import bpy
import mathutils

from blender_utils import (
    SOURCES_DIR,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    ensure_node_tree,
    export_glb,
    join_and_assign,
    make_pbr_mat,
    mesh_objs,
    normalize_root_and_center,
    reground_z0,
    tri_count,
)


def build_street_lamp(out_dir: str) -> None:
    print("\n--- Building street_lamp.glb ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "street_lamp_01", "street_lamp_01_1k.gltf")
    bpy.ops.import_scene.gltf(filepath=src)

    objs = mesh_objs()
    normalize_root_and_center(objs, rot_z_rad=0.0, target_axis=2, target_size=5.6)

    for o in list(mesh_objs()):
        if len(o.data.materials) > 1:
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.mesh.separate(type="MATERIAL")

    pole_objs = []
    bulb_objs = []
    for o in list(mesh_objs()):
        mname = (o.data.materials[0].name if o.data.materials and o.data.materials[0] else "").lower()
        if "bulb" in mname or "glass" in mname:
            bulb_objs.append(o)
        else:
            pole_objs.append(o)

    if not pole_objs or not bulb_objs:
        raise RuntimeError(f"street_lamp_01 missing pole/bulb split: pole={len(pole_objs)} bulb={len(bulb_objs)}")

    bpy.ops.object.select_all(action="DESELECT")
    for o in pole_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = pole_objs[0]
    if len(pole_objs) > 1:
        bpy.ops.object.join()
    pole = bpy.context.view_layer.objects.active
    pole.name = "lamp_pole"
    pole.data.name = "lamp_pole"
    decimate_object(pole, 3200, preserve_sharp=True, sharp_angle_deg=42.0)

    # Lift crushed near-black street_lamp_01 diffuse toward rich dark coastal bronze/verdigris-iron
    # (~#32403c base / #465852 highlights) and clamp roughness~0.42, metallic~0.62 in-memory so
    # golden-hour and moonlight rim highlights sculpt the fluted post cleanly without crushing to #000000.
    pole_mat = pole.data.materials[0] if pole.data.materials else None
    if pole_mat and pole_mat.node_tree:
        nt = pole_mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is not None:
            bc_inp = bsdf.inputs.get("Base Color")
            if bc_inp and bc_inp.is_linked:
                src_node = bc_inp.links[0].from_node
                if src_node.type == "TEX_IMAGE" and src_node.image is not None:
                    src_img = src_node.image
                    w, h = src_img.size[0], src_img.size[1]
                    src_px = list(src_img.pixels[:])
                    # Copy & lift pixels in-memory (NEVER modify assets/sources/!)
                    new_diff = bpy.data.images.new("lamp_pole_bronze_diff", width=w, height=h, alpha=True)
                    new_diff.colorspace_settings.name = "sRGB"
                    out_px = [0.0] * len(src_px)
                    for i in range(0, len(src_px), 4):
                        # Blend source luminance variation into dark coastal bronze / verdigris-iron palette
                        lum = 0.299 * src_px[i] + 0.587 * src_px[i + 1] + 0.114 * src_px[i + 2]
                        t = max(0.0, min(1.0, (lum - 0.08) / 0.30))
                        # Deep crevice #222e2b -> mid verdigris-bronze #3a4a45 -> worn highlight #596960
                        out_px[i + 0] = min(1.0, 0.133 + 0.215 * t + 0.06 * max(0.0, src_px[i] - lum))
                        out_px[i + 1] = min(1.0, 0.180 + 0.232 * t + 0.04 * max(0.0, src_px[i + 1] - lum))
                        out_px[i + 2] = min(1.0, 0.168 + 0.208 * t + 0.04 * max(0.0, src_px[i + 2] - lum))
                        out_px[i + 3] = 1.0
                    new_diff.pixels[:] = out_px
                    new_diff.pack()
                    src_node.image = new_diff

            # Remap metallic/roughness ARM image so G=roughness ~0.42 (0.37..0.48), B=metallic ~0.62 (0.56..0.68)
            r_inp = bsdf.inputs.get("Roughness")
            m_inp = bsdf.inputs.get("Metallic")
            arm_img_node = None
            if r_inp and r_inp.is_linked:
                sep = r_inp.links[0].from_node
                if sep.type == "SEPARATE_COLOR" and sep.inputs["Color"].is_linked:
                    cand = sep.inputs["Color"].links[0].from_node
                    if cand.type == "TEX_IMAGE" and cand.image is not None:
                        arm_img_node = cand
            if arm_img_node is not None:
                aimg = arm_img_node.image
                aw, ah = aimg.size[0], aimg.size[1]
                apx = list(aimg.pixels[:])
                new_arm = bpy.data.images.new("lamp_pole_bronze_arm", width=aw, height=ah, alpha=True)
                new_arm.colorspace_settings.name = "Non-Color"
                aout = [0.0] * len(apx)
                for i in range(0, len(apx), 4):
                    ao_v = max(0.45, apx[i + 0])  # Prevent harsh black AO crush
                    r_v = max(0.36, min(0.50, 0.34 + 0.16 * apx[i + 1]))
                    m_v = max(0.54, min(0.70, 0.56 + 0.12 * apx[i + 2]))
                    aout[i + 0] = ao_v
                    aout[i + 1] = r_v
                    aout[i + 2] = m_v
                    aout[i + 3] = 1.0
                new_arm.pixels[:] = aout
                new_arm.pack()
                arm_img_node.image = new_arm
            else:
                if r_inp and not r_inp.is_linked:
                    r_inp.default_value = 0.42
                if m_inp and not m_inp.is_linked:
                    m_inp.default_value = 0.62

    bulb_mat = make_pbr_mat("mat_lamp_bulb", (0.95, 0.88, 0.72, 1.0), 0.24, 0.0)
    bulb = join_and_assign(bulb_objs, "lamp_bulb", bulb_mat)
    decimate_object(bulb, 360)

    print(f"  lamp_pole: {tri_count(pole):,} tris | lamp_bulb: {tri_count(bulb):,} tris")
    export_glb(os.path.join(out_dir, "street_lamp.glb"), textures_max=True)


def _hash2d(ix: int, iy: int) -> float:
    n = (ix * 374761393 + iy * 668265263) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFFFF) / float(0xFFFFFF)


def _value_noise(x: float, y: float, period: int) -> float:
    ix0 = int(math.floor(x)) % period
    iy0 = int(math.floor(y)) % period
    ix1 = (ix0 + 1) % period
    iy1 = (iy0 + 1) % period
    fx = x - math.floor(x)
    fy = y - math.floor(y)
    sx = fx * fx * (3.0 - 2.0 * fx)
    sy = fy * fy * (3.0 - 2.0 * fy)
    a = _hash2d(ix0, iy0)
    b = _hash2d(ix1, iy0)
    c = _hash2d(ix0, iy1)
    d = _hash2d(ix1, iy1)
    return (a * (1.0 - sx) + b * sx) * (1.0 - sy) + (c * (1.0 - sx) + d * sx) * sy


def _make_cast_iron_hydrant_mat() -> bpy.types.Material:
    """Create a weathered matte-satin crimson cast-iron PBR material (#a81d1d, roughness 0.52-0.72) with micro-bump."""
    size = 256
    diff_img = bpy.data.images.new("hydrant_iron_diff", width=size, height=size, alpha=True)
    mr_img = bpy.data.images.new("hydrant_iron_mr", width=size, height=size, alpha=True)
    nor_img = bpy.data.images.new("hydrant_iron_nor", width=size, height=size, alpha=True)

    hfield = [0.0] * (size * size)
    diff_px = [0.0] * (size * size * 4)
    mr_px = [0.0] * (size * size * 4)
    for y in range(size):
        v = y / float(size)
        for x in range(size):
            u = x / float(size)
            n1 = _value_noise(u * 24.0, v * 24.0, 24)
            n2 = _value_noise(u * 52.0, v * 52.0, 52)
            n3 = _value_noise(u * 96.0, v * 96.0, 96)
            hf = 0.20 * n1 + 0.35 * n2 + 0.45 * n3
            hfield[y * size + x] = hf
            # Clean satin crimson variation + fine cast-iron micro-grain (zero lumpy play-doh blobs).
            var = 0.96 + 0.07 * (n1 * 0.30 + n2 * 0.40 + n3 * 0.30)
            idx = (y * size + x) * 4
            # Rich satin crimson cast-iron paint
            diff_px[idx + 0] = min(1.0, 0.62 * var)
            diff_px[idx + 1] = min(1.0, 0.088 * var)
            diff_px[idx + 2] = min(1.0, 0.082 * var)
            diff_px[idx + 3] = 1.0
            # glTF metallicRoughness: G=roughness (0.44-0.58), B=metallic (~0.08 painted cast iron)
            mr_px[idx + 0] = 1.0
            mr_px[idx + 1] = 0.44 + 0.14 * (1.0 - n2 * 0.5 - n3 * 0.5)
            mr_px[idx + 2] = 0.08
            mr_px[idx + 3] = 1.0

    nor_px = [0.0] * (size * size * 4)
    strength = 0.35
    for y in range(size):
        ym = (y - 1) % size
        yp = (y + 1) % size
        for x in range(size):
            xm = (x - 1) % size
            xp = (x + 1) % size
            dx = (hfield[y * size + xp] - hfield[y * size + xm]) * strength
            dy = (hfield[yp * size + x] - hfield[ym * size + x]) * strength
            inv = 1.0 / math.sqrt(dx * dx + dy * dy + 1.0)
            idx = (y * size + x) * 4
            nor_px[idx + 0] = (-dx * inv) * 0.5 + 0.5
            nor_px[idx + 1] = (-dy * inv) * 0.5 + 0.5
            nor_px[idx + 2] = inv * 0.5 + 0.5
            nor_px[idx + 3] = 1.0

    # Write pixels cleanly into alpha=True images (matching palm_frond_alpha pattern) and save BEFORE reloading!
    diff_path = os.path.join(SOURCES_DIR, "hydrant_iron_diff.png")
    mr_path = os.path.join(SOURCES_DIR, "hydrant_iron_mr.png")
    nor_path = os.path.join(SOURCES_DIR, "hydrant_iron_nor.png")
    for im, px, fp in [(diff_img, diff_px, diff_path), (mr_img, mr_px, mr_path), (nor_img, nor_px, nor_path)]:
        im.pixels[:] = px
        im.filepath_raw = fp
        im.file_format = "PNG"
        im.save()
        bpy.data.images.remove(im)

    diff_loaded = bpy.data.images.load(diff_path, check_existing=False)
    diff_loaded.colorspace_settings.name = "sRGB"
    mr_loaded = bpy.data.images.load(mr_path, check_existing=False)
    mr_loaded.colorspace_settings.name = "Non-Color"
    nor_loaded = bpy.data.images.load(nor_path, check_existing=False)
    nor_loaded.colorspace_settings.name = "Non-Color"

    mat = bpy.data.materials.new(name="mat_hydrant_crimson")
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.39, 0.015, 0.015, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Metallic"].default_value = 0.08
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    dnode = nt.nodes.new("ShaderNodeTexImage")
    dnode.image = diff_loaded
    nt.links.new(dnode.outputs["Color"], bsdf.inputs["Base Color"])

    mnode = nt.nodes.new("ShaderNodeTexImage")
    mnode.image = mr_loaded
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(mnode.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nnode = nt.nodes.new("ShaderNodeTexImage")
    nnode.image = nor_loaded
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.35
    nt.links.new(nnode.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _add_lathe_profile(profile: list[tuple[float, float]], segs: int, mat: bpy.types.Material, name: str) -> bpy.types.Object:
    """Revolve a (radius, z) profile cleanly around Z with beveled shading and cylindrical UVs."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-4:
            v = bm.verts.new((0.0, 0.0, z))
            rings.append([v])
        else:
            ring = []
            for s in range(segs):
                a = (s / float(segs)) * 2.0 * math.pi
                ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
            rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        if len(r0) == 1 and len(r1) > 1:
            for s in range(segs):
                bm.faces.new((r0[0], r1[(s + 1) % segs], r1[s]))
        elif len(r0) > 1 and len(r1) == 1:
            for s in range(segs):
                bm.faces.new((r0[s], r0[(s + 1) % segs], r1[0]))
        elif len(r0) > 1 and len(r1) > 1:
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    # Mark edges sharper than 38° crisp via EdgeSplit? Better: smooth only gradual bends!
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    # Assign clean cylindrical UVs
    uv_layer = me.uv_layers.new(name="UVMap").data
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            ang = math.atan2(co.y, co.x) / (2.0 * math.pi) + 0.5
            uv_layer[li].uv = (ang * 1.5, co.z * 2.0)
    # Smooth faces except sharp horizontal steps / flanges
    me.calc_normals_split() if hasattr(me, "calc_normals_split") else None
    for p in me.polygons:
        p.use_smooth = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    es = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    es.split_angle = math.radians(38.0)
    bpy.ops.object.modifier_apply(modifier=es.name)
    return obj


def _add_prism_part(verts: int, radius: float, depth: float, loc: tuple[float, float, float], rot_euler: tuple[float, float, float], mat: bpy.types.Material, name: str, bevel_w: float = 0.0) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot_euler)
    o = bpy.context.view_layer.objects.active
    o.name = name
    if bevel_w > 0.0:
        bev = o.modifiers.new(name="Bevel", type="BEVEL")
        bev.width = bevel_w
        bev.segments = 1
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(35.0)
        bpy.ops.object.modifier_apply(modifier=bev.name)
    if not o.data.uv_layers:
        o.data.uv_layers.new(name="UVMap")
    uvd = o.data.uv_layers.active.data
    for poly in o.data.polygons:
        for li in poly.loop_indices:
            co = o.data.vertices[o.data.loops[li].vertex_index].co
            uvd[li].uv = (co.x * 4.0 + 0.5, co.y * 4.0 + co.z * 4.0 + 0.5)
    o.data.materials.clear()
    o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = False
    return o


def build_fire_hydrant(out_dir: str) -> None:
    print("\n--- Building fire_hydrant.glb (precision classic American street hydrant + cast-iron PBR) ---")
    clear_scene()
    red_mat = _make_cast_iron_hydrant_mat()
    # Crisp reflective brushed gold-brass hardware for operating nut and pentagonal nozzle caps
    brass_mat = make_pbr_mat("mat_hydrant_brass", (0.76, 0.56, 0.20, 1.0), 0.24, 0.92)
    iron_dark_mat = make_pbr_mat("mat_hydrant_dark_iron", (0.12, 0.13, 0.15, 1.0), 0.48, 0.78)

    # Classic American dry-barrel fire hydrant silhouette (exact 0.86m tall, dead-level flanges & nozzles!)
    profile = [
        (0.0, 0.0),
        (0.205, 0.0),       # Wide circular cast-iron base flange resting flush on y=0
        (0.205, 0.032),
        (0.188, 0.044),
        (0.146, 0.056),     # Flared ankle collar
        (0.128, 0.092),
        (0.118, 0.140),     # Lower barrel shaft
        (0.118, 0.350),
        (0.130, 0.370),     # Subtle nozzle-band swell
        (0.132, 0.600),
        (0.172, 0.612),     # Bonnet flange collar (bolted horizontal ring)
        (0.176, 0.628),
        (0.176, 0.652),
        (0.168, 0.662),
        (0.136, 0.668),     # Dome bonnet curve
        (0.132, 0.710),
        (0.112, 0.752),
        (0.076, 0.782),
        (0.036, 0.796),
        (0.032, 0.806),     # Weather shield collar
        (0.0, 0.806),
    ]
    parts = [_add_lathe_profile(profile, 28, red_mat, "hydrant_body")]

    # Crisp top pentagonal operating nut (brass)
    parts.append(_add_prism_part(5, 0.026, 0.054, (0.0, 0.0, 0.833), (0.0, 0.0, 0.0), brass_mat, "top_nut", bevel_w=0.003))
    # Subtle brass collar ring right under operating nut
    parts.append(_add_prism_part(16, 0.040, 0.014, (0.0, 0.0, 0.807), (0.0, 0.0, 0.0), iron_dark_mat, "nut_washer", bevel_w=0.002))

    # 8 distinct hex bolts on the circular base flange (z=0.032) + 8 distinct hex bolts on the bonnet flange (z=0.652)
    for bi in range(8):
        ang = (bi / 8.0) * 2.0 * math.pi + (math.pi / 8.0)
        parts.append(_add_prism_part(6, 0.016, 0.026, (math.cos(ang) * 0.174, math.sin(ang) * 0.174, 0.044), (0.0, 0.0, ang), iron_dark_mat, f"base_bolt_{bi}", bevel_w=0.002))
        parts.append(_add_prism_part(6, 0.014, 0.024, (math.cos(ang) * 0.156, math.sin(ang) * 0.156, 0.664), (0.0, 0.0, ang), iron_dark_mat, f"bonnet_bolt_{bi}", bevel_w=0.002))

    # Dead-level (0°) front steamer nozzle (-Y in Blender -> +Z in glTF facing Front 3/4 camera!)
    nz_z = 0.455
    parts.append(_add_prism_part(20, 0.088, 0.070, (0.0, -0.145, nz_z), (math.pi * 0.5, 0.0, 0.0), red_mat, "steamer_neck", bevel_w=0.004))
    parts.append(_add_prism_part(20, 0.104, 0.026, (0.0, -0.180, nz_z), (math.pi * 0.5, 0.0, 0.0), red_mat, "steamer_flange", bevel_w=0.004))
    parts.append(_add_prism_part(20, 0.094, 0.032, (0.0, -0.204, nz_z), (math.pi * 0.5, 0.0, 0.0), brass_mat, "steamer_cap", bevel_w=0.004))
    parts.append(_add_prism_part(5, 0.030, 0.034, (0.0, -0.226, nz_z), (math.pi * 0.5, 0.0, 0.0), brass_mat, "steamer_nut", bevel_w=0.003))

    # Two dead-level (0°) horizontal side hose nozzles (±X)
    sn_z = 0.495
    for sx, tag in [(-1.0, "l"), (1.0, "r")]:
        parts.append(_add_prism_part(18, 0.056, 0.074, (sx * 0.145, 0.0, sn_z), (0.0, math.pi * 0.5, 0.0), red_mat, f"side_neck_{tag}", bevel_w=0.003))
        parts.append(_add_prism_part(18, 0.069, 0.022, (sx * 0.182, 0.0, sn_z), (0.0, math.pi * 0.5, 0.0), red_mat, f"side_flange_{tag}", bevel_w=0.003))
        parts.append(_add_prism_part(18, 0.061, 0.026, (sx * 0.200, 0.0, sn_z), (0.0, math.pi * 0.5, 0.0), brass_mat, f"side_cap_{tag}", bevel_w=0.003))
        parts.append(_add_prism_part(5, 0.022, 0.028, (sx * 0.219, 0.0, sn_z), (0.0, math.pi * 0.5, 0.0), brass_mat, f"side_nut_{tag}", bevel_w=0.002))

    # 8 subtle vertical barrel flutes / ribs around lower shaft for crisp silhouette highlights
    for fi in range(8):
        ang = (fi / 8.0) * 2.0 * math.pi
        parts.append(_add_prism_part(4, 0.011, 0.215, (math.cos(ang) * 0.119, math.sin(ang) * 0.119, 0.245), (0.0, 0.0, ang), red_mat, f"flute_{fi}"))

    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    hyd = bpy.context.view_layer.objects.active
    hyd.name = "fire_hydrant"
    hyd.data.name = "fire_hydrant"
    reground_z0([hyd])
    print(f"  fire_hydrant: {tri_count(hyd):,} tris (precision cast-iron + brass hardware)")
    export_glb(os.path.join(out_dir, "fire_hydrant.glb"), textures_max=False)


def build_coastal_bench(out_dir: str) -> None:
    print("\n--- Building coastal_bench.glb (modular_street_seating slatted park bench) ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "modular_street_seating", "modular_street_seating_1k.gltf")
    bpy.ops.import_scene.gltf(filepath=src)

    keep_names = {"seat", "seat_back", "crossbar", "back_support_r", "back_support_l", "legs_single", "arm_rest_01"}
    for o in list(mesh_objs()):
        if o.name not in keep_names:
            bpy.data.objects.remove(o, do_unlink=True)

    # Apply world transforms first so sliding & mirroring around seat world center X is exact!
    apply_transform_and_unparent(list(mesh_objs()))
    seat_obj = bpy.data.objects["seat"]
    xs = [v.co.x for v in seat_obj.data.vertices]
    center_x = (min(xs) + max(xs)) * 0.5
    seat_min_x = min(xs)
    # Slide legs_single & arm_rest_01 flush inward against the timber seat edge (eliminates floating air gap!)
    for part_name, inset in [("legs_single", 0.015), ("arm_rest_01", -0.025)]:
        po = bpy.data.objects.get(part_name)
        if po is None:
            continue
        p_max_x = max(v.co.x for v in po.data.vertices)
        dx_slide = (seat_min_x + inset) - p_max_x
        po.data.transform(mathutils.Matrix.Translation((dx_slide, 0.0, 0.0)))
        po.data.update()

    # Also nudge back_support_r & back_support_l slightly inward so brackets hug timber slats tightly
    for bs_name, dx_in in [("back_support_r", 0.06), ("back_support_l", -0.06)]:
        bso = bpy.data.objects.get(bs_name)
        if bso is not None:
            bso.data.transform(mathutils.Matrix.Translation((dx_in, 0.0, 0.0)))
            bso.data.update()

    for src_name, dup_name in [("legs_single", "legs_single_l"), ("arm_rest_01", "arm_rest_l")]:
        src_o = bpy.data.objects.get(src_name)
        if src_o is None:
            continue
        dup = src_o.copy()
        dup.data = src_o.data.copy()
        dup.name = dup_name
        bpy.context.scene.collection.objects.link(dup)
        m = (
            mathutils.Matrix.Translation((center_x, 0.0, 0.0))
            @ mathutils.Matrix.Diagonal((-1.0, 1.0, 1.0, 1.0))
            @ mathutils.Matrix.Translation((-center_x, 0.0, 0.0))
        )
        dup.data.transform(m)
        dup.data.update()
        # Flip winding after mirror scale so outward normals stay correct
        bpy.ops.object.select_all(action="DESELECT")
        dup.select_set(True)
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.flip_normals()
        bpy.ops.object.mode_set(mode="OBJECT")

    # Lightly decimate heavy metal supports while keeping timber slats 100% untouched!
    metal_budgets = {
        "legs_single": 850,
        "legs_single_l": 850,
        "back_support_r": 420,
        "back_support_l": 420,
        "arm_rest_01": 240,
        "arm_rest_l": 240,
    }
    for name, budget in metal_budgets.items():
        obj = bpy.data.objects.get(name)
        if obj is not None:
            decimate_object(obj, budget, preserve_sharp=True, sharp_angle_deg=40.0)

    objs = mesh_objs()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    bench = bpy.context.view_layer.objects.active
    bench.name = "coastal_bench"
    bench.data.name = "coastal_bench"

    # Rotate 180° so the slatted front seat faces Front 3/4 camera!
    normalize_root_and_center([bench], rot_z_rad=math.pi, target_axis=2, target_size=0.86)
    # Classic ~1.72m coastal promenade bench proportions
    bench.data.transform(mathutils.Matrix.Diagonal((0.84, 0.96, 1.0, 1.0)))
    bench.data.update()
    reground_z0([bench])

    # Keep GLB comfortably under 4 MB maxBytes (3 PBR material sets)
    for img in bpy.data.images:
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(512, 512)

    print(f"  coastal_bench: {tri_count(bench):,} tris")
    export_glb(os.path.join(out_dir, "coastal_bench.glb"), textures_max=True)
