"""Modular Blender 5.3 builder for coastal foliage & terrain props."""

from __future__ import annotations

import math
import os
import bmesh
import bpy
import mathutils

from blender_utils import (
    SOURCES_DIR,
    TEX_DIR,
    clear_scene,
    decimate_object,
    ensure_node_tree,
    export_glb,
    join_and_assign,
    make_textured_pbr_mat,
    mesh_objs,
    normalize_root_and_center,
    reground_z0,
    tri_count,
    world_bounds,
)


def _clear_custom_normals(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if obj.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()


def _remap_roughness_image(img: bpy.types.Image, min_r: float = 0.78, max_r: float = 0.96, zero_metallic: bool = True) -> None:
    """Remap glTF metallicRoughness green (roughness) channel to natural matte range and pack in memory."""
    w, h = img.size[0], img.size[1]
    if w == 0 or h == 0:
        return
    px = list(img.pixels)
    gs = px[1::4]
    g_min = min(gs)
    g_max = max(gs)
    span = max(1e-4, g_max - g_min)
    for i in range(0, len(px), 4):
        t = (px[i + 1] - g_min) / span
        px[i + 1] = min(1.0, max(0.0, min_r + t * (max_r - min_r)))
        if zero_metallic:
            px[i + 2] = 0.0
    # Copy to a fresh packed image so we never mutate files on disk in assets/sources/
    img.pixels[:] = px
    img.pack()


def _tint_image_rgb(img: bpy.types.Image, mul_r: float, mul_g: float, mul_b: float) -> None:
    """Scale RGB channels of an image in memory and pack so glTF exports the adjusted pixels."""
    w, h = img.size[0], img.size[1]
    if w == 0 or h == 0:
        return
    px = list(img.pixels)
    for i in range(0, len(px), 4):
        px[i + 0] = min(1.0, max(0.0, px[i + 0] * mul_r))
        px[i + 1] = min(1.0, max(0.0, px[i + 1] * mul_g))
        px[i + 2] = min(1.0, max(0.0, px[i + 2] * mul_b))
    img.pixels[:] = px
    img.pack()


def make_palm_frond_material() -> bpy.types.Material:
    """Create a clean, moiré-free feathered palm-frond RGBA alpha-cutout material (512x512)."""
    w, h = 512, 512
    img = bpy.data.images.new("palm_frond_alpha", width=w, height=h, alpha=True)
    pixels = [0.0] * (w * h * 4)
    for y in range(h):
        v = y / float(h - 1)
        # Smooth solid tapering central rachis spine
        spine_half = 0.044 * (1.0 - v * 0.65)
        env = math.sin(min(1.0, v * 1.02) * math.pi) ** 0.58
        for x in range(w):
            u = (x / float(w - 1)) * 2.0 - 1.0
            au = abs(u)
            alpha = 0.0
            is_spine = au <= spine_half and v <= 0.96
            if is_spine:
                alpha = 1.0
            elif au <= 0.96 * env + 0.04 and 0.04 < v < 0.98:
                # 13 bold curved tropical leaflets per side (clean solid bands, zero moiré stipple!)
                curve = au * 0.24 + (au * au) * 0.14
                phase = (v - curve) * 13.5
                frac = phase - math.floor(phase)
                rel_u = au / max(0.08, env)
                # Broad solid leaflet base tapering gracefully to rounded tip
                leaflet_w = 0.78 * (1.0 - 0.52 * (rel_u ** 1.35))
                if abs(frac - 0.5) < leaflet_w * 0.5:
                    alpha = 1.0
            if alpha > 0.0:
                idx = (y * w + x) * 4
                if is_spine:
                    # Warm olive-brown central rachis
                    t_s = v * 0.30
                    pixels[idx + 0] = min(1.0, 0.24 + t_s * 0.14)
                    pixels[idx + 1] = min(1.0, 0.34 + t_s * 0.12)
                    pixels[idx + 2] = min(1.0, 0.12 + t_s * 0.04)
                else:
                    # Rich natural emerald-olive (#3e7d47) base -> warm sunlit olive tips (#7fb052)
                    tip = min(1.0, max(0.0, au * 0.58 + v * 0.42))
                    shade = 0.76 + 0.24 * (1.0 - au * 0.28)
                    r = (0.243 * (1.0 - tip) + 0.498 * tip) * shade
                    g = (0.490 * (1.0 - tip) + 0.690 * tip) * shade
                    b = (0.278 * (1.0 - tip) + 0.322 * tip) * shade
                    pixels[idx + 0] = min(1.0, r)
                    pixels[idx + 1] = min(1.0, g)
                    pixels[idx + 2] = min(1.0, b)
                pixels[idx + 3] = 1.0
    img.pixels[:] = pixels
    out_png = os.path.join(SOURCES_DIR, "palm_frond_alpha.png")
    img.filepath_raw = out_png
    img.file_format = "PNG"
    img.save()

    mat = bpy.data.materials.new(name="mat_palm_frond")
    mat.use_backface_culling = False
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.54
    bsdf.inputs["Metallic"].default_value = 0.0
    tex = nt.nodes.new("ShaderNodeTexImage")
    loaded = bpy.data.images.load(out_png, check_existing=False)
    loaded.colorspace_settings.name = "sRGB"
    tex.image = loaded
    thresh = nt.nodes.new("ShaderNodeMath")
    thresh.operation = "GREATER_THAN"
    thresh.inputs[1].default_value = 0.45
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], thresh.inputs[0])
    nt.links.new(thresh.outputs["Value"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _build_frond_tier(
    src_fronds: bpy.types.Object,
    cx: float,
    cy: float,
    pz: float,
    rot_z_deg: float,
    scale_xy: float,
    scale_z: float,
    dz_offset: float,
    droop: float,
) -> bpy.types.Object:
    tier = src_fronds.copy()
    tier.data = src_fronds.data.copy()
    bpy.context.scene.collection.objects.link(tier)
    t_to = mathutils.Matrix.Translation((-cx, -cy, -pz))
    t_back = mathutils.Matrix.Translation((cx, cy, pz + dz_offset))
    rot = mathutils.Matrix.Rotation(math.radians(rot_z_deg), 4, "Z")
    sca = mathutils.Matrix.Diagonal((scale_xy, scale_xy, scale_z, 1.0))
    tier.data.transform(t_back @ rot @ sca @ t_to)
    if abs(droop) > 1e-4:
        radii = [math.hypot(v.co.x - cx, v.co.y - cy) for v in tier.data.vertices]
        r_max = max(0.25, max(radii))
        for vi, v in enumerate(tier.data.vertices):
            rn = radii[vi] / r_max
            v.co.z += droop * (rn ** 1.65)
    tier.data.update()
    return tier


def build_palm_tree(out_dir: str) -> None:
    print("\n--- Building palm_tree.glb (PalmTree_1 sturdy ringed trunk + lush 3-tier feathered crown) ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "PalmTree_1.glb")
    bpy.ops.import_scene.gltf(filepath=src)

    objs = mesh_objs()
    normalize_root_and_center(objs, rot_z_rad=0.0, target_axis=2, target_size=9.2)

    # Weld split polygon soup into continuous trunk & frond blades WITHOUT subdividing fronds!
    for o in objs:
        _clear_custom_normals(o)
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.remove_doubles(threshold=0.002)
        bpy.ops.object.mode_set(mode="OBJECT")

    for o in list(mesh_objs()):
        if len(o.data.materials) > 1:
            bpy.ops.object.select_all(action="DESELECT")
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
            bpy.ops.mesh.separate(type="MATERIAL")

    trunk_objs = []
    leaf_objs = []
    for o in list(mesh_objs()):
        mn = (o.data.materials[0].name if o.data.materials and o.data.materials[0] else "").lower()
        if "wood" in mn or "bark" in mn or "trunk" in mn or "brown" in mn:
            trunk_objs.append(o)
        else:
            leaf_objs.append(o)

    if not trunk_objs or not leaf_objs:
        all_o = sorted(mesh_objs(), key=lambda x: world_bounds([x])[0][2])
        trunk_objs = [all_o[0]]
        leaf_objs = all_o[1:]

    bark_diff = os.path.join(TEX_DIR, "palm_tree_bark", "palm_tree_bark_diffuse_1k.jpg")
    bark_nor = os.path.join(TEX_DIR, "palm_tree_bark", "palm_tree_bark_nor_gl_1k.jpg")
    bark_arm = os.path.join(TEX_DIR, "palm_tree_bark", "palm_tree_bark_arm_1k.jpg")
    # Boost normal_strength=1.85 & denser vertical repeat so horizontal palm bark rings clearly read!
    bark_mat = make_textured_pbr_mat("mat_palm_bark", bark_diff, bark_nor, bark_arm, uv_scale=(1.4, 6.8), normal_strength=1.85)

    trunk = join_and_assign(trunk_objs, "palm_trunk", bark_mat)
    # Subdivide ONLY the trunk for silky-smooth sturdy curvature & flared collar (~370 tris)
    bpy.ops.object.select_all(action="DESELECT")
    trunk.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    sub = trunk.modifiers.new(name="TrunkSubsurf", type="SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.ops.object.modifier_apply(modifier=sub.name)

    bmin_t, bmax_t = world_bounds([trunk])
    hz = max(0.1, bmax_t[2] - bmin_t[2])

    base_pts = [v.co for v in trunk.data.vertices if (v.co.z - bmin_t[2]) / hz <= 0.12]
    top_pts = [v.co for v in trunk.data.vertices if (v.co.z - bmin_t[2]) / hz >= 0.88]
    base_cx = sum(p.x for p in base_pts) / max(1, len(base_pts))
    base_cy = sum(p.y for p in base_pts) / max(1, len(base_pts))
    old_top_cx = sum(p.x for p in top_pts) / max(1, len(top_pts))
    old_top_cy = sum(p.y for p in top_pts) / max(1, len(top_pts))

    slices = 16
    ring_cx = [0.0] * slices
    ring_cy = [0.0] * slices
    ring_n = [0] * slices
    for v in trunk.data.vertices:
        si = min(slices - 1, max(0, int(((v.co.z - bmin_t[2]) / hz) * slices)))
        ring_cx[si] += v.co.x
        ring_cy[si] += v.co.y
        ring_n[si] += 1
    for si in range(slices):
        if ring_n[si] > 0:
            ring_cx[si] /= ring_n[si]
            ring_cy[si] /= ring_n[si]
        else:
            ring_cx[si] = base_cx
            ring_cy[si] = base_cy

    def _sample_old_center(t: float) -> tuple[float, float]:
        f = max(0.0, min(slices - 1.0001, t * (slices - 1)))
        i0 = int(f)
        i1 = min(slices - 1, i0 + 1)
        a = f - i0
        return (
            ring_cx[i0] * (1.0 - a) + ring_cx[i1] * a,
            ring_cy[i0] * (1.0 - a) + ring_cy[i1] * a,
        )

    # Graceful coastal beach-palm lean + sturdy trunk with dramatic 2.0x flared root collar!
    lean_x = 0.34
    lean_y = 0.10
    for v in trunk.data.vertices:
        t = max(0.0, min(1.0, (v.co.z - bmin_t[2]) / hz))
        ocx, ocy = _sample_old_center(t)
        target_cx = base_cx + lean_x * math.sin(t * math.pi * 0.56)
        target_cy = base_cy + lean_y * (t ** 1.4)
        flare = 0.72 * math.exp(-t * 7.8)
        taper = 1.92 - 0.66 * t + flare
        v.co.x = target_cx + (v.co.x - ocx) * taper
        v.co.y = target_cy + (v.co.y - ocy) * taper
    trunk.data.update()

    if not trunk.data.uv_layers:
        trunk.data.uv_layers.new(name="UVMap")
    uv_layer = trunk.data.uv_layers.active.data
    bmin_t2, bmax_t2 = world_bounds([trunk])
    hz2 = max(0.1, bmax_t2[2] - bmin_t2[2])
    for poly in trunk.data.polygons:
        for li in poly.loop_indices:
            v = trunk.data.vertices[trunk.data.loops[li].vertex_index].co
            t = max(0.0, min(1.0, (v.z - bmin_t2[2]) / hz2))
            tcx = base_cx + lean_x * math.sin(t * math.pi * 0.56)
            tcy = base_cy + lean_y * (t ** 1.4)
            ang = (math.atan2(v.y - tcy, v.x - tcx) / (2.0 * math.pi)) + 0.5
            uv_layer[li].uv = (ang, t)

    new_top_cx = base_cx + lean_x * math.sin(math.pi * 0.56)
    new_top_cy = base_cy + lean_y
    top_dx = new_top_cx - old_top_cx
    top_dy = new_top_cy - old_top_cy

    frond_mat = make_palm_frond_material()
    fronds = join_and_assign(leaf_objs, "palm_fronds", frond_mat)
    fronds.data.transform(mathutils.Matrix.Translation((top_dx, top_dy, -0.08)))
    fronds.data.update()

    bpy.ops.object.select_all(action="DESELECT")
    fronds.select_set(True)
    bpy.context.view_layer.objects.active = fronds
    bpy.ops.mesh.separate(type="LOOSE")
    parts = [o for o in mesh_objs() if o != trunk]
    bmin_f, bmax_f = world_bounds(parts)
    cx = (bmin_f[0] + bmax_f[0]) * 0.5
    cy = (bmin_f[1] + bmax_f[1]) * 0.5
    for part in parts:
        if not part.data.uv_layers:
            part.data.uv_layers.new(name="UVMap")
        uvd = part.data.uv_layers.active.data
        radii = [math.hypot(v.co.x - cx, v.co.y - cy) for v in part.data.vertices]
        r_min = min(radii)
        r_max = max(r_min + 0.1, max(radii))
        ang_sum_x = sum(v.co.x - cx for v in part.data.vertices)
        ang_sum_y = sum(v.co.y - cy for v in part.data.vertices)
        axis_len = max(1e-4, math.hypot(ang_sum_x, ang_sum_y))
        ax_x, ax_y = ang_sum_x / axis_len, ang_sum_y / axis_len
        px_x, px_y = -ax_y, ax_x
        lat_vals = [(v.co.x - cx) * px_x + (v.co.y - cy) * px_y for v in part.data.vertices]
        l_max = max(0.15, max(abs(x) for x in lat_vals))
        for poly in part.data.polygons:
            for li in poly.loop_indices:
                vi = part.data.loops[li].vertex_index
                vv = part.data.vertices[vi].co
                u_val = 0.5 + (((vv.x - cx) * px_x + (vv.y - cy) * px_y) / l_max) * 0.48
                v_val = max(0.0, min(1.0, (radii[vi] - r_min) / (r_max - r_min)))
                uvd[li].uv = (u_val, v_val)

    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    fronds = bpy.context.view_layer.objects.active
    fronds.name = "palm_fronds"
    fronds.data.name = "palm_fronds"

    # Keep fronds UNDECIMATED for razor-clean alpha leaflet UVs! 3 lush radial tiers = ~18-22 fronds
    pz = bmin_f[2] + (bmax_f[2] - bmin_f[2]) * 0.50
    fronds_main = _build_frond_tier(fronds, cx, cy, pz, rot_z_deg=0.0, scale_xy=1.12, scale_z=1.0, dz_offset=0.0, droop=-0.16)
    fronds_lower = _build_frond_tier(fronds, cx, cy, pz, rot_z_deg=38.0, scale_xy=1.22, scale_z=0.92, dz_offset=-0.26, droop=-0.48)
    fronds_upper = _build_frond_tier(fronds, cx, cy, pz, rot_z_deg=19.0, scale_xy=0.82, scale_z=1.02, dz_offset=0.20, droop=0.28)
    bpy.data.objects.remove(fronds, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    trunk.select_set(True)
    fronds_main.select_set(True)
    fronds_lower.select_set(True)
    fronds_upper.select_set(True)
    bpy.context.view_layer.objects.active = trunk
    bpy.ops.object.join()
    palm = bpy.context.view_layer.objects.active
    palm.name = "palm_tree"
    palm.data.name = "palm_tree"
    for p in palm.data.polygons:
        p.use_smooth = True
    # Safety cap only if exceeding budget
    if tri_count(palm) > 5800:
        decimate_object(palm, 5600)
    reground_z0([palm])

    for img in bpy.data.images:
        if "palm_frond_alpha" in img.name:
            continue
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(512, 512)
        if "diff" in img.name.lower():
            # Deeper richer warm weathered coastal brown bark
            _tint_image_rgb(img, 0.44, 0.34, 0.25)
        elif "arm" in img.name.lower():
            _remap_roughness_image(img, min_r=0.82, max_r=0.96, zero_metallic=True)

    print(f"  palm_tree: {tri_count(palm):,} tris (sturdy ringed brown bark + 3-tier clean feathered fronds)")
    export_glb(os.path.join(out_dir, "palm_tree.glb"), textures_max=False)


def _import_and_join(src_rel: str, mesh_name: str) -> bpy.types.Object:
    clear_scene()
    src = os.path.join(SOURCES_DIR, src_rel)
    bpy.ops.import_scene.gltf(filepath=src)
    objs = mesh_objs()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    prop = bpy.context.view_layer.objects.active
    prop.name = mesh_name
    prop.data.name = mesh_name
    return prop


def build_coastal_shrub(out_dir: str) -> None:
    print("\n--- Building coastal_shrub.glb (calathea_orbifolia_01 lush broad-leaf rosette) ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "calathea_orbifolia_01", "calathea_orbifolia_01_1k.gltf")
    bpy.ops.import_scene.gltf(filepath=src)
    src_objs = mesh_objs()
    for mat in bpy.data.materials:
        mat.use_backface_culling = False

    # Re-center each plant at local bottom-center (0, 0, 0) and decimate proportionally
    clumps = []
    for o in src_objs:
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bmin, bmax = world_bounds([o])
        cx = (bmin[0] + bmax[0]) * 0.5
        cy = (bmin[1] + bmax[1]) * 0.5
        mz = bmin[2]
        o.data.transform(mathutils.Matrix.Translation((-cx, -cy, -mz)))
        o.data.update()
        t0 = tri_count(o)
        budget = 850 if t0 > 5000 else (620 if t0 > 3000 else 360)
        decimate_object(o, budget)
        clumps.append(o)

    # Sort descending by height/spread: a (largest), b, c, d, e
    clumps.sort(key=lambda x: world_bounds([x])[1][2], reverse=True)
    p_a, p_b, p_c, p_d, p_e = clumps[0], clumps[1], clumps[2], clumps[3], clumps[4]

    def _place(src_o: bpy.types.Object, dx: float, dy: float, dz: float, rz_deg: float, rx_deg: float, sc_xy: float, sc_z: float, dup: bool = False) -> bpy.types.Object:
        obj = src_o.copy() if dup else src_o
        if dup:
            obj.data = src_o.data.copy()
            bpy.context.scene.collection.objects.link(obj)
        mat = (
            mathutils.Matrix.Translation((dx, dy, dz))
            @ mathutils.Matrix.Rotation(math.radians(rz_deg), 4, "Z")
            @ mathutils.Matrix.Rotation(math.radians(rx_deg), 4, "X")
            @ mathutils.Matrix.Diagonal((sc_xy, sc_xy, sc_z, 1.0))
        )
        obj.data.transform(mat)
        obj.data.update()
        return obj

    # Dense lush rounded coastal tropical shrub rosette (~4,280 tris total, zero bare gaps!)
    placed = [
        _place(p_a, 0.04, 0.00, 0.0, 0.0, 3.0, 1.15, 1.25, dup=False),
        _place(p_a, -0.05, 0.04, 0.0, 175.0, 4.0, 1.08, 1.18, dup=True),
        _place(p_b, 0.02, -0.08, 0.0, 88.0, 6.0, 1.25, 1.32, dup=False),
        _place(p_b, -0.02, 0.09, 0.0, 265.0, 6.0, 1.22, 1.28, dup=True),
        _place(p_c, 0.00, 0.00, 0.04, 42.0, 4.0, 1.20, 1.38, dup=False),
        _place(p_d, 0.14, 0.12, 0.0, 130.0, 10.0, 1.35, 1.45, dup=False),
        _place(p_e, -0.14, -0.10, 0.0, 310.0, 10.0, 1.35, 1.45, dup=False),
    ]

    bpy.ops.object.select_all(action="DESELECT")
    for o in placed:
        o.select_set(True)
    bpy.context.view_layer.objects.active = placed[0]
    bpy.ops.object.join()
    prop = bpy.context.view_layer.objects.active
    prop.name = "coastal_shrub"
    prop.data.name = "coastal_shrub"
    for p in prop.data.polygons:
        p.use_smooth = True
    normalize_root_and_center([prop], rot_z_rad=0.0, target_axis=0, target_size=1.65)
    # Shift slightly yellowish-olive Calathea leaves into rich coastal emerald-olive (#3e7d47-#5c9c4e)
    for img in bpy.data.images:
        if img.size[0] > 512 or img.size[1] > 512:
            img.scale(512, 512)
        if "diff" in img.name.lower():
            _tint_image_rgb(img, 0.68, 1.08, 0.78)
        elif "rough" in img.name.lower():
            _remap_roughness_image(img, min_r=0.45, max_r=0.72, zero_metallic=True)
    reground_z0([prop])
    print(f"  coastal_shrub: {tri_count(prop):,} tris")
    export_glb(os.path.join(out_dir, "coastal_shrub.glb"), textures_max=True)


def _flatten_and_broaden_base(obj: bpy.types.Object, skirt_frac: float = 0.22, flare: float = 0.30, flat_frac: float = 0.12) -> None:
    """Seat rock/cliff solidly on z=0 by flaring the lower skirt slightly outward and flattening bottom overhang."""
    bmin, bmax = world_bounds([obj])
    cx = (bmin[0] + bmax[0]) * 0.5
    cy = (bmin[1] + bmax[1]) * 0.5
    zmin = bmin[2]
    hz = max(1e-4, bmax[2] - zmin)
    for v in obj.data.vertices:
        t = (v.co.z - zmin) / hz
        if t < skirt_frac:
            k = (skirt_frac - t) / skirt_frac
            s = 1.0 + flare * (k ** 1.35)
            v.co.x = cx + (v.co.x - cx) * s
            v.co.y = cy + (v.co.y - cy) * s
        if t < flat_frac:
            v.co.z = zmin + (v.co.z - zmin) * 0.25
    obj.data.update()


def build_coast_rock(out_dir: str) -> None:
    print("\n--- Building coast_rock.glb (boulder_01) ---")
    prop = _import_and_join(os.path.join("boulder_01", "boulder_01_1k.gltf"), "coast_rock")
    # Stitch Poly Haven's split-triangle export (114k boundary edges -> 0 watertight manifold)
    bpy.ops.object.select_all(action="DESELECT")
    prop.select_set(True)
    bpy.context.view_layer.objects.active = prop
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode="OBJECT")
    _clear_custom_normals(prop)
    decimate_object(prop, 2400)
    _flatten_and_broaden_base(prop, skirt_frac=0.22, flare=0.30, flat_frac=0.12)
    bmin, bmax = world_bounds([prop])
    dx = max(1e-5, bmax[0] - bmin[0])
    dy = max(1e-5, bmax[1] - bmin[1])
    target_axis = 0 if dx >= dy else 1
    normalize_root_and_center([prop], rot_z_rad=0.0, target_axis=target_axis, target_size=2.6)
    for p in prop.data.polygons:
        p.use_smooth = True
    for img in bpy.data.images:
        if "rough" in img.name.lower() or "arm" in img.name.lower():
            _remap_roughness_image(img, min_r=0.76, max_r=0.95, zero_metallic=True)
    reground_z0([prop])
    print(f"  coast_rock: {tri_count(prop):,} tris")
    export_glb(os.path.join(out_dir, "coast_rock.glb"), textures_max=True)


def build_coastal_cliff(out_dir: str) -> None:
    print("\n--- Building coastal_cliff.glb (watertight 5-boulder stratified sandstone headland) ---")
    clear_scene()
    src = os.path.join(SOURCES_DIR, "boulder_01", "boulder_01_1k.gltf")
    bpy.ops.import_scene.gltf(filepath=src)
    base_objs = mesh_objs()
    bpy.ops.object.select_all(action="DESELECT")
    for o in base_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = base_objs[0]
    if len(base_objs) > 1:
        bpy.ops.object.join()
    base = bpy.context.view_layer.objects.active
    base.name = "cliff_unit"

    # Stitch Poly Haven's split-triangle export (114k boundary edges -> watertight manifold)
    bpy.ops.object.select_all(action="DESELECT")
    base.select_set(True)
    bpy.context.view_layer.objects.active = base
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode="OBJECT")
    _clear_custom_normals(base)
    decimate_object(base, 1120)
    _flatten_and_broaden_base(base, skirt_frac=0.22, flare=0.26, flat_frac=0.14)
    normalize_root_and_center([base], rot_z_rad=0.0, target_axis=0, target_size=1.0)

    # Asymmetric stepped coastal sandstone headland (5 overlapping non-mirrored boulder scans, ~5,600 tris!)
    # (tx, ty, tz, rx_deg, ry_deg, rz_deg, sx, sy, sz)
    placements = [
        (-0.08, 0.04, 0.0, 2.0, -3.0, 18.0, 1.05, 0.86, 1.24),   # Central tall peak
        (0.32, 0.06, 0.0, -3.0, 2.0, 126.0, 0.86, 0.78, 0.96),   # Secondary east ridge
        (-0.46, -0.05, 0.0, 2.0, 3.0, 242.0, 0.82, 0.74, 0.82),  # West terraced buttress
        (0.62, -0.10, 0.0, 0.0, -2.0, 72.0, 0.68, 0.64, 0.56),   # Lower east coastal spur
        (0.06, -0.22, 0.0, -2.0, 0.0, 312.0, 0.78, 0.68, 0.52),  # Front broad grounded apron
    ]

    parts = []
    for idx, (tx, ty, tz, rx, ry, rz, sx, sy, sz) in enumerate(placements):
        obj = base if idx == 0 else base.copy()
        if idx > 0:
            obj.data = base.data.copy()
            bpy.context.scene.collection.objects.link(obj)
        mat = (
            mathutils.Matrix.Translation((tx, ty, tz))
            @ mathutils.Matrix.Rotation(math.radians(rz), 4, "Z")
            @ mathutils.Matrix.Rotation(math.radians(ry), 4, "Y")
            @ mathutils.Matrix.Rotation(math.radians(rx), 4, "X")
            @ mathutils.Matrix.Diagonal((sx, sy, sz, 1.0))
        )
        obj.data.transform(mat)
        obj.data.update()
        parts.append(obj)

    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    prop = bpy.context.view_layer.objects.active
    prop.name = "coastal_cliff"
    prop.data.name = "coastal_cliff"
    for p in prop.data.polygons:
        p.use_smooth = True

    # Normalize max horizontal dimension to 24.0m, and seat base firmly flat at z=0
    bmin, bmax = world_bounds([prop])
    dx = max(1e-5, bmax[0] - bmin[0])
    dy = max(1e-5, bmax[1] - bmin[1])
    target_axis = 0 if dx >= dy else 1
    normalize_root_and_center([prop], rot_z_rad=0.0, target_axis=target_axis, target_size=24.0)

    # Dial in monumental headland proportions: ~24m W x ~10.0m H x ~11.5m D
    bmin2, bmax2 = world_bounds([prop])
    cur_h = max(0.1, bmax2[2] - bmin2[2])
    cur_d = max(0.1, bmax2[1] - bmin2[1])
    sy_fix = (11.4 / cur_d) if cur_d < 10.5 else 1.0
    sz_fix = (9.9 / cur_h) if (cur_h < 9.0 or cur_h > 11.2) else 1.0
    if abs(sy_fix - 1.0) > 0.01 or abs(sz_fix - 1.0) > 0.01:
        prop.data.transform(mathutils.Matrix.Diagonal((1.0, sy_fix, sz_fix, 1.0)))
        prop.data.update()

    _flatten_and_broaden_base(prop, skirt_frac=0.14, flare=0.10, flat_frac=0.06)
    reground_z0([prop])

    for img in bpy.data.images:
        if "rough" in img.name.lower() or "arm" in img.name.lower():
            _remap_roughness_image(img, min_r=0.78, max_r=0.96, zero_metallic=True)

    print(f"  coastal_cliff: {tri_count(prop):,} tris")
    export_glb(os.path.join(out_dir, "coastal_cliff.glb"), textures_max=True)
