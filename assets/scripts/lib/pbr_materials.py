"""Reusable Blender 5.3 Principled BSDF material builders and mesh polish helpers."""

from __future__ import annotations

import math
import os
from collections.abc import Callable
import bmesh
import bpy

from lib.blender_utils import TEX_DIR


RGBA = tuple[float, float, float, float]


def ensure_node_tree(mat: bpy.types.Material) -> bpy.types.NodeTree:
    """Blender 5.3-safe material node tree accessor (avoids deprecated use_nodes=True where present)."""
    if mat.node_tree is None:
        mat.use_nodes = True
    return mat.node_tree


def make_pbr_mat(
    name: str,
    color: RGBA,
    roughness: float,
    metallic: float,
    emission: RGBA | None = None,
    emission_strength: float = 0.0,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.03,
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
    if coat_weight > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_matte_dielectric_mat(
    name: str,
    color: RGBA,
    roughness: float = 0.85,
    metallic: float = 0.0,
) -> bpy.types.Material:
    return make_pbr_mat(name, color, roughness, metallic)


def make_satin_alloy_mat(
    name: str,
    color: RGBA,
    roughness: float = 0.28,
    metallic: float = 0.86,
) -> bpy.types.Material:
    return make_pbr_mat(name, color, roughness, metallic)


def make_clearcoat_paint_mat(
    name: str,
    color: RGBA,
    roughness: float = 0.20,
    metallic: float = 0.32,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.03,
) -> bpy.types.Material:
    return make_pbr_mat(
        name,
        color,
        roughness,
        metallic,
        coat_weight=coat_weight,
        coat_roughness=coat_roughness,
    )


def make_emissive_mat(
    name: str,
    base_color: RGBA,
    roughness: float,
    emission_color: RGBA,
    emission_strength: float,
    metallic: float = 0.0,
) -> bpy.types.Material:
    return make_pbr_mat(
        name,
        base_color,
        roughness,
        metallic,
        emission=emission_color,
        emission_strength=emission_strength,
    )


def make_tinted_glass_mat(
    name: str,
    color: RGBA,
    roughness: float = 0.04,
    metallic: float = 0.28,
) -> bpy.types.Material:
    return make_pbr_mat(name, color, roughness, metallic)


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


def _enhance_stucco_maps(nor_img: bpy.types.Image, arm_img: bpy.types.Image) -> None:
    """Amplify real plaster normal relief and roughness mottling without repeating grids."""
    w, h = nor_img.size[0], nor_img.size[1]
    if w > 0 and h > 0:
        px = list(nor_img.pixels)
        for y in range(h):
            row = y * w * 4
            for x in range(w):
                i = row + x * 4
                n = ((x * 374761393 + y * 668265263) ^ ((x * y) * 1274126177)) & 0xFFFF
                gr = (n / 65535.0 - 0.5) * 0.045
                px[i] = max(0.0, min(1.0, 0.5 + (px[i] - 0.5) * 3.6 + gr))
                px[i + 1] = max(0.0, min(1.0, 0.5 + (px[i + 1] - 0.5) * 3.6 - gr * 0.7))
        nor_img.pixels[:] = px
        nor_img.update()
        nor_img.pack()
    aw, ah = arm_img.size[0], arm_img.size[1]
    if aw > 0 and ah > 0:
        apx = list(arm_img.pixels)
        for y in range(ah):
            row = y * aw * 4
            for x in range(aw):
                i = row + x * 4
                n = ((x * 1597334677 + y * 3812015801) >> 16) & 0xFFFF
                gr = (n / 65535.0 - 0.5) * 0.08
                apx[i + 1] = max(0.70, min(0.96, 0.85 + (apx[i + 1] - 0.72) * 2.2 + gr))
        arm_img.pixels[:] = apx
        arm_img.update()
        arm_img.pack()


def make_stucco_material(
    name: str = "stucco_mat",
    vcol_layer: str = "Color",
    normal_strength: float = 0.68,
    roughness: float = 0.86,
    enhance: bool = False,
    scale_512: bool = False,
    tex_set: str = "beige_wall_001",
) -> bpy.types.Material:
    """Vertex-colored plaster stucco backed by a Poly Haven ARM + normal map set when present."""
    mat = bpy.data.materials.new(name=name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = vcol_layer
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0

    arm_p = os.path.join(TEX_DIR, tex_set, f"{tex_set}_arm_1k.jpg")
    nor_p = os.path.join(TEX_DIR, tex_set, f"{tex_set}_nor_gl_1k.jpg")
    if os.path.exists(nor_p) and os.path.exists(arm_p):
        tc = nt.nodes.new("ShaderNodeTexCoord")
        arm_i = bpy.data.images.load(arm_p, check_existing=True)
        nor_i = bpy.data.images.load(nor_p, check_existing=True)
        if scale_512:
            arm_i.scale(512, 512)
            nor_i.scale(512, 512)
        if enhance:
            _enhance_stucco_maps(nor_i, arm_i)
        arm_i.colorspace_settings.name = "Non-Color"
        nor_i.colorspace_settings.name = "Non-Color"

        arm_n = nt.nodes.new("ShaderNodeTexImage")
        arm_n.image = arm_i
        nt.links.new(tc.outputs["UV"], arm_n.inputs["Vector"])
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(arm_n.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

        nor_n = nt.nodes.new("ShaderNodeTexImage")
        nor_n.image = nor_i
        nt.links.new(tc.outputs["UV"], nor_n.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(nor_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def clean_weld_and_normals(
    obj: bpy.types.Object,
    merge_dist: float = 0.0005,
    recalc_normals: bool = True,
    clear_custom_normals: bool = True,
    delete_faces_pred: Callable[[bmesh.types.BMFace], bool] | None = None,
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


def apply_edge_split(obj: bpy.types.Object, angle_deg: float = 40.0) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    es = obj.modifiers.new(name="CrispCreases", type="EDGE_SPLIT")
    es.split_angle = math.radians(angle_deg)
    es.use_edge_angle = True
    es.use_edge_sharp = True
    bpy.ops.object.modifier_apply(modifier=es.name)


def assign_mat_no_rejoin(obj: bpy.types.Object, mat: bpy.types.Material) -> None:
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def delete_faces_in_edit(
    obj: bpy.types.Object,
    pred: Callable[[bmesh.types.BMFace], bool],
) -> int:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(obj.data)
    victims = [f for f in bm.faces if pred(f)]
    if victims:
        bmesh.ops.delete(bm, geom=victims, context="FACES")
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    return len(victims)
