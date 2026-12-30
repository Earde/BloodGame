"""Shared Blender 5.3 normalization, material, and glTF export utilities for BloodGame."""

from __future__ import annotations

import math
import os
import bpy
import mathutils


REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SOURCES_DIR = os.path.join(REPO_ROOT, "assets", "sources")
TEX_DIR = os.path.join(REPO_ROOT, "web", "public", "assets", "textures")


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_objs() -> list[bpy.types.Object]:
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def tri_count(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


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


def decimate_object(obj: bpy.types.Object, target_tris: int, preserve_sharp: bool = False, sharp_angle_deg: float = 36.0) -> None:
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


def ensure_node_tree(mat: bpy.types.Material) -> bpy.types.NodeTree:
    """Blender 5.3-safe material node tree accessor (avoids deprecated use_nodes=True where present)."""
    if mat.node_tree is None:
        mat.use_nodes = True
    return mat.node_tree


def make_pbr_mat(
    name: str,
    color: tuple[float, float, float, float],
    roughness: float,
    metallic: float,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = ensure_node_tree(mat)
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_textured_pbr_mat(
    name: str,
    diff_path: str,
    nor_path: str,
    arm_path: str,
    uv_scale: tuple[float, float] = (1.0, 1.0),
    normal_strength: float = 1.15,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    diff_node = nt.nodes.new("ShaderNodeTexImage")
    diff_img = bpy.data.images.load(diff_path, check_existing=True)
    diff_img.colorspace_settings.name = "sRGB"
    diff_node.image = diff_img
    nt.links.new(mapping.outputs["Vector"], diff_node.inputs["Vector"])
    nt.links.new(diff_node.outputs["Color"], bsdf.inputs["Base Color"])

    arm_node = nt.nodes.new("ShaderNodeTexImage")
    arm_img = bpy.data.images.load(arm_path, check_existing=True)
    arm_img.colorspace_settings.name = "Non-Color"
    arm_node.image = arm_img
    nt.links.new(mapping.outputs["Vector"], arm_node.inputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(arm_node.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nor_node = nt.nodes.new("ShaderNodeTexImage")
    nor_img = bpy.data.images.load(nor_path, check_existing=True)
    nor_img.colorspace_settings.name = "Non-Color"
    nor_node.image = nor_img
    nt.links.new(mapping.outputs["Vector"], nor_node.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(nor_node.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def join_and_assign(objs: list[bpy.types.Object], name: str, mat: bpy.types.Material) -> bpy.types.Object:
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
    shift = mathutils.Matrix.Scale(scale, 4) @ mathutils.Matrix.Translation((-cx, -cy, -mz + ground_z / scale))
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
