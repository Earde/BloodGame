"""Shared Blender 5.3 scene, geometry normalization, and glTF export utilities."""

from __future__ import annotations

import math
import os
import bmesh
import bpy
import mathutils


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
    bmin = [1e9, 1e9, 1e9]
    bmax = [-1e9, -1e9, -1e9]
    for o in objs:
        ev = o.evaluated_get(depsgraph)
        me = ev.to_mesh()
        for v in me.vertices:
            w = o.matrix_world @ v.co
            if w.x < bmin[0]:
                bmin[0] = w.x
            if w.y < bmin[1]:
                bmin[1] = w.y
            if w.z < bmin[2]:
                bmin[2] = w.z
            if w.x > bmax[0]:
                bmax[0] = w.x
            if w.y > bmax[1]:
                bmax[1] = w.y
            if w.z > bmax[2]:
                bmax[2] = w.z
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
    objs: list[bpy.types.Object], name: str, mat: bpy.types.Material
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
    if joined.data.color_attributes:
        while len(joined.data.color_attributes) > 0:
            joined.data.color_attributes.remove(joined.data.color_attributes[0])
    for p in joined.data.polygons:
        p.use_smooth = True
    return joined


def normalize_root_and_center(
    objs: list[bpy.types.Object],
    rot_z_rad: float = 0.0,
    target_axis: int | None = None,
    target_size: float | None = None,
    ground_z: float = 0.0,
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


def downscale_scene_images(max_dim: int = 512) -> None:
    """Keep packed GLB textures crisp while staying well below VRAM & 8MB/GLB budgets."""
    for img in bpy.data.images:
        if img.size[0] > max_dim or img.size[1] > max_dim:
            scale = max_dim / float(max(img.size[0], img.size[1]))
            new_w = max(1, int(round(img.size[0] * scale)))
            new_h = max(1, int(round(img.size[1] * scale)))
            img.scale(new_w, new_h)
            try:
                img.pack()
            except RuntimeError:
                pass


def export_glb(out_path: str, textures_max: bool = False) -> None:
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
