"""Shared Blender 5.3 scene, geometry normalization, and glTF export utilities."""

from __future__ import annotations

import math
import os
import bmesh
import bpy
import mathutils
from mathutils.bvhtree import BVHTree


RGBA = tuple[float, float, float, float]


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str: str, shade: float = 1.0) -> RGBA:
    h = hex_str.lstrip("#")
    return tuple(
        min(1.0, max(0.0, srgb_to_linear(int(h[i : i + 2], 16) / 255.0) * shade))
        for i in (0, 2, 4)
    ) + (1.0,)  # type: ignore[return-value]


def paint_obj(
    faces,
    color: RGBA | None = None,
    col_layer=None,
    mat_idx: int | None = None,
    smooth: bool | None = None,
) -> None:
    for f in faces:
        if mat_idx is not None:
            f.material_index = mat_idx
        if smooth is not None:
            f.smooth = smooth
        if col_layer is not None and color is not None:
            for loop in f.loops:
                loop[col_layer] = color


def make_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    color: RGBA | None = None,
    col_layer=None,
    mat_idx: int = 0,
    rot: mathutils.Matrix | None = None,
    smooth: bool | None = None,
) -> list[bmesh.types.BMFace]:
    xf = mathutils.Matrix.Translation(center)
    if rot is not None:
        xf = xf @ rot
    xf = xf @ mathutils.Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vset = set(res["verts"])
    faces = [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)]
    paint_obj(faces, color=color, col_layer=col_layer, mat_idx=mat_idx, smooth=smooth)
    return faces


def rounded_rect_pts(hx: float, hy: float, r: float, corner_segs: int = 8) -> list[tuple[float, float]]:
    """Generate CCW 2D rounded-rectangle perimeter points centered at origin."""
    rr = max(0.0, min(r, hx * 0.95, hy * 0.95))
    segs = max(1, corner_segs)
    corners = ((hx - rr, hy - rr, 0.0), (-hx + rr, hy - rr, math.pi * 0.5),
               (-hx + rr, -hy + rr, math.pi), (hx - rr, -hy + rr, math.pi * 1.5))
    return [(cx + math.cos(a + math.pi * 0.5 * i / segs) * rr,
             cy + math.sin(a + math.pi * 0.5 * i / segs) * rr)
            for cx, cy, a in corners for i in range(segs + 1)]


def make_bmesh_beveled_box(
    bm: bmesh.types.BMesh, center: tuple[float, float, float], size: tuple[float, float, float],
    bevel_width: float = 0.02, segments: int = 1, mat_idx: int = 0,
    rot: mathutils.Matrix | None = None,
) -> list[bmesh.types.BMFace]:
    """Append a beveled box directly into an existing BMesh and return its faces."""
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((*size, 1.0)))
    vset = set(res["verts"])
    edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
    if bevel_width > 0.0 and edges:
        bev = bmesh.ops.bevel(bm, geom=edges, offset=min(bevel_width, min(size) * 0.45),
                              segments=max(1, segments), profile=0.5, affect="EDGES", clamp_overlap=True)
        vset.update(bev.get("verts", ()))
    faces = [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)]
    paint_obj(faces, mat_idx=mat_idx, smooth=True)
    return faces


def apply_box_uv(
    bm: bmesh.types.BMesh,
    scale: float = 0.44,
    layer_name: str | None = None,
) -> None:
    uv = bm.loops.layers.uv.get(layer_name) if layer_name else None
    if uv is None:
        uv = bm.loops.layers.uv.new(layer_name) if layer_name else bm.loops.layers.uv.verify()
    for f in bm.faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for loop in f.loops:
            co = loop.vert.co
            loop[uv].uv = (co.y * scale, co.z * scale) if nx >= ny and nx >= nz else (
                (co.x * scale, co.z * scale) if ny >= nz else (co.x * scale, co.y * scale)
            )


def apply_texel_box_uv(
    bm: bmesh.types.BMesh,
    px_per_meter: float = 256.0,
    tex_size: float = 1024.0,
    layer_name: str | None = None,
) -> None:
    apply_box_uv(bm, scale=px_per_meter / max(1.0, tex_size), layer_name=layer_name)


def apply_bevel_and_weighted_normals(
    obj: bpy.types.Object,
    width: float = 0.015,
    segments: int = 1,
    angle_deg: float = 35.0,
    weight: int = 60,
) -> None:
    """Blender 5.3-safe smooth shading with angle bevel and area-weighted normals."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for p in obj.data.polygons:
        p.use_smooth = True
    if width > 0.0:
        bev = obj.modifiers.new(name="BevelNorm", type="BEVEL")
        bev.limit_method, bev.angle_limit = "ANGLE", math.radians(angle_deg)
        bev.width, bev.segments = width, max(1, segments)
        bev.harden_normals, bev.use_clamp_overlap = False, True
        bpy.ops.object.modifier_apply(modifier=bev.name)
    wn = obj.modifiers.new(name="WeightedNorm", type="WEIGHTED_NORMAL")
    wn.mode, wn.weight, wn.thresh, wn.keep_sharp = "FACE_AREA", max(1, min(100, int(weight))), 0.01, True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    obj.data.update()


def make_beveled_box(
    name: str,
    size: tuple[float, float, float],
    loc: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel_width: float = 0.02,
    segments: int = 2,
    mat: bpy.types.Material | None = None,
) -> bpy.types.Object:
    """Create a smooth beveled box with area-weighted normals (no use_auto_smooth)."""
    bm = bmesh.new()
    xf = mathutils.Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    if bevel_width > 0.0:
        clamped = min(bevel_width, min(size) * 0.45)
        bmesh.ops.bevel(
            bm, geom=list(bm.edges), offset=clamped, segments=max(1, segments),
            profile=0.5, affect="EDGES", clamp_overlap=True,
        )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=60)
    return obj


def transfer_dome_normals(
    obj: bpy.types.Object,
    center: tuple[float, float, float] | None = None,
    upward_bias: float = 0.35,
) -> None:
    """Set smooth radial-dome custom split normals so foliage wraps golden-hour light."""
    me = obj.data
    if not me.vertices:
        return
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    ctr = mathutils.Vector(center) if center is not None else mathutils.Vector((
        (min(v.co.x for v in me.vertices) + max(v.co.x for v in me.vertices)) * 0.5,
        (min(ys) + max(ys)) * 0.5, (min(zs) + max(zs)) * 0.5,
    ))
    up = mathutils.Vector((0.0, 0.0, upward_bias))
    for p in me.polygons:
        p.use_smooth = True
    normals = []
    for v in me.vertices:
        d = (v.co - ctr) + up
        d = mathutils.Vector((0.0, 0.0, 1.0)) if d.length < 1e-5 else d.normalized()
        normals.append((d.x, d.y, d.z))
    me.normals_split_custom_set_from_vertices(normals)
    me.update()


def _fibonacci_hemi_basis(count: int) -> list[tuple[float, float, float]]:
    golden = math.pi * (3.0 - math.sqrt(5.0))
    dirs: list[tuple[float, float, float]] = []
    for i in range(max(1, count)):
        z = (i + 0.5) / float(count)
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append((math.cos(theta) * r, math.sin(theta) * r, z))
    return dirs


def bake_ao_cavity_height_vcol(
    obj: bpy.types.Object,
    samples: int = 16,
    attr_name: str = "Col",
    distance: float = 1.2,
) -> None:
    """Pack deterministic (R=AO, G=convex curvature, B=local height, A=1) into CORNER BYTE_COLOR."""
    me = obj.data
    if not me.polygons or not me.vertices:
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bm.normal_update()
    bvh = BVHTree.FromBMesh(bm, epsilon=1e-5)

    zs = [v.co.z for v in bm.verts]
    z_min, z_span = min(zs), max(1e-5, max(zs) - min(zs))
    n_rays = max(4, min(int(samples), 12 if len(bm.verts) > 6000 else 16))
    hemi = _fibonacci_hemi_basis(n_rays)
    inv_rays = 1.0 / float(n_rays)
    eps_off = max(0.003, distance * 0.004)
    v_rgb: dict[int, tuple[float, float, float, float]] = {}

    for v in bm.verts:
        curv_sum, curv_cnt = 0.0, 0
        for e in v.link_edges:
            if len(e.link_faces) == 2:
                f0, f1 = e.link_faces[0], e.link_faces[1]
                mid_diff = f1.calc_center_median() - f0.calc_center_median()
                if mid_diff.length > 1e-6:
                    curv_sum += (-1.0 if f0.normal.dot(mid_diff) >= 0.0 else 1.0) * f0.normal.angle(f1.normal, 0.0)
                    curv_cnt += 1
        curv = 0.5 if curv_cnt == 0 else max(0.0, min(1.0, 0.5 + (curv_sum / curv_cnt) * 0.55))
        n = v.normal.normalized() if v.normal.length > 1e-5 else mathutils.Vector((0.0, 0.0, 1.0))
        ref = mathutils.Vector((1.0, 0.0, 0.0) if abs(n.x) < 0.85 else (0.0, 1.0, 0.0))
        t = ref.cross(n).normalized()
        b = n.cross(t)
        origin, occ = v.co + n * eps_off, 0.0
        for hx, hy, hz in hemi:
            hit_loc, _hn, _hi, hit_dist = bvh.ray_cast(origin, t * hx + b * hy + n * hz, distance)
            if hit_loc is not None and hit_dist is not None:
                occ += 1.0 - (hit_dist / distance)
        v_rgb[v.index] = (max(0.08, min(1.0, 1.0 - occ * inv_rays)), curv, max(0.0, min(1.0, (v.co.z - z_min) / z_span)), 1.0)
    bm.free()

    existing = me.color_attributes.get(attr_name)
    if existing is not None:
        me.color_attributes.remove(existing)
    ca = me.color_attributes.new(name=attr_name, type="BYTE_COLOR", domain="CORNER")
    for poly in me.polygons:
        for li in poly.loop_indices:
            ca.data[li].color = v_rgb[me.loops[li].vertex_index]
    idx = list(me.color_attributes).index(ca)
    me.color_attributes.active_color_index = idx
    me.color_attributes.render_color_index = idx
    me.update()


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SOURCES_DIR = os.path.join(REPO_ROOT, "assets", "sources")
TEX_DIR = os.path.join(REPO_ROOT, "web", "public", "assets", "textures")


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_objs() -> list[bpy.types.Object]:
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def tri_count(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def box_matrix(
    center: tuple[float, float, float],
    size: tuple[float, float, float],
) -> mathutils.Matrix:
    return mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal(
        (size[0], size[1], size[2], 1.0)
    )


def world_bounds(objs: list[bpy.types.Object]) -> tuple[list[float], list[float]]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bmin, bmax = [1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]
    for o in objs:
        ev = o.evaluated_get(depsgraph)
        me = ev.to_mesh()
        for v in me.vertices:
            w = o.matrix_world @ v.co
            for i in range(3):
                if w[i] < bmin[i]: bmin[i] = w[i]
                if w[i] > bmax[i]: bmax[i] = w[i]
        ev.to_mesh_clear()
    return bmin, bmax


def apply_transform_and_unparent(objs: list[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    if not objs:
        return
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def decimate_object(
    obj: bpy.types.Object,
    target_tris: int,
    preserve_sharp: bool = False,
    sharp_angle_deg: float = 36.0,
) -> None:
    current = tri_count(obj)
    if current <= target_tris or current == 0:
        return
    ratio = max(0.001, min(0.95, target_tris / float(current)))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if preserve_sharp:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="DESELECT")
        bpy.ops.mesh.edges_select_sharp(sharpness=math.radians(sharp_angle_deg))
        bpy.ops.mesh.mark_sharp()
        bpy.ops.object.mode_set(mode="OBJECT")
    mod = obj.modifiers.new(name="DecimateNorm", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if preserve_sharp:
        mod.delimit = {"SHARP"}
    bpy.ops.object.modifier_apply(modifier=mod.name)


def join_and_assign(
    objs: list[bpy.types.Object], name: str, mat: bpy.types.Material, keep_vcol: bool = True
) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    joined.data.materials.clear()
    joined.data.materials.append(mat)
    if not keep_vcol and joined.data.color_attributes:
        while len(joined.data.color_attributes) > 0:
            joined.data.color_attributes.remove(joined.data.color_attributes[0])
    for p in joined.data.polygons:
        p.use_smooth = True
    return joined


def normalize_root_and_center(
    objs: list[bpy.types.Object], rot_z_rad: float = 0.0, target_axis: int | None = None,
    target_size: float | None = None, ground_z: float = 0.0,
) -> float:
    apply_transform_and_unparent(objs)
    if abs(rot_z_rad) > 1e-6:
        rmat = mathutils.Matrix.Rotation(rot_z_rad, 4, "Z")
        for o in objs:
            o.data.transform(rmat)
            o.data.update()

    bmin, bmax = world_bounds(objs)
    scale = 1.0
    if target_axis is not None and target_size is not None:
        cur = max(1e-5, bmax[target_axis] - bmin[target_axis])
        scale = target_size / cur

    cx = (bmin[0] + bmax[0]) * 0.5
    cy = (bmin[1] + bmax[1]) * 0.5
    mz = bmin[2]
    shift = mathutils.Matrix.Scale(scale, 4) @ mathutils.Matrix.Translation(
        (-cx, -cy, -mz + ground_z / scale)
    )
    for o in objs:
        o.data.transform(shift)
        o.data.update()
    return scale


def reground_z0(objs: list[bpy.types.Object]) -> None:
    bmin, _ = world_bounds(objs)
    if abs(bmin[2]) > 1e-4:
        shift = mathutils.Matrix.Translation((0.0, 0.0, -bmin[2]))
        for o in objs:
            o.data.transform(shift)
            o.data.update()


def drop_unused_images() -> None:
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)


def downscale_scene_images(max_dim: int = 1024) -> None:
    """Keep packed GLB textures crisp while staying well below VRAM & 8MB/GLB budgets."""
    for img in bpy.data.images:
        if img.size[0] > max_dim or img.size[1] > max_dim:
            scale = max_dim / float(max(img.size[0], img.size[1]))
            img.scale(max(1, int(round(img.size[0] * scale))), max(1, int(round(img.size[1] * scale))))
            try:
                img.pack()
            except RuntimeError:
                pass


def export_lod1_glb(out_path: str, ratio: float = 0.35, min_tris: int = 120) -> str:
    """Duplicate scene meshes, collapse-decimate > min_tris, export <stem>_lod1.glb, and clean up."""
    stem, _ = os.path.splitext(out_path)
    lod1_path = f"{stem}_lod1.glb"
    os.makedirs(os.path.dirname(lod1_path) or ".", exist_ok=True)
    src_objs = mesh_objs()
    if not src_objs:
        return ""
    clamped_ratio = max(0.05, min(0.95, float(ratio)))
    dups: list[bpy.types.Object] = []
    dup_meshes: list[bpy.types.Mesh] = []
    try:
        for obj in src_objs:
            dup = obj.copy()
            dup_mesh = obj.data.copy()
            dup.data = dup_mesh
            bpy.context.scene.collection.objects.link(dup)
            dups.append(dup)
            dup_meshes.append(dup_mesh)
            if tri_count(dup) > min_tris:
                bpy.ops.object.select_all(action="DESELECT")
                dup.select_set(True)
                bpy.context.view_layer.objects.active = dup
                mod = dup.modifiers.new(name="Lod1Decimate", type="DECIMATE")
                mod.decimate_type = "COLLAPSE"
                mod.ratio = clamped_ratio
                mod.use_collapse_triangulate = True
                mod.delimit = {"UV", "SHARP"}
                bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.ops.object.select_all(action="DESELECT")
        for dup in dups:
            dup.select_set(True)
        bpy.context.view_layer.objects.active = dups[0]
        bpy.ops.export_scene.gltf(
            filepath=lod1_path,
            use_selection=True,
            export_format="GLB",
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_vertex_color="ACTIVE",
            export_materials="EXPORT",
            export_image_format="AUTO",
        )
        size = os.path.getsize(lod1_path)
        total_t = sum(tri_count(d) for d in dups)
        print(f"EXPORTED LOD1 {os.path.basename(lod1_path)} | {size:,} bytes | {total_t:,} tris")
    finally:
        for dup in dups:
            bpy.data.objects.remove(dup, do_unlink=True)
        for me in dup_meshes:
            if me.users == 0:
                bpy.data.meshes.remove(me, do_unlink=True)
    return lod1_path


def export_glb(
    out_path: str, textures_max: bool = False, export_vertex_color: str = "ACTIVE"
) -> None:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color=export_vertex_color,
        export_materials="EXPORT",
        export_image_format="JPEG" if textures_max else "AUTO",
    )
    size = os.path.getsize(out_path)
    total_t = sum(tri_count(o) for o in mesh_objs())
    bmin, bmax = world_bounds(mesh_objs())
    print(
        f"EXPORTED {os.path.basename(out_path)} | {size:,} bytes | {total_t:,} tris | "
        f"min={[round(x, 3) for x in bmin]} max={[round(x, 3) for x in bmax]}"
    )
