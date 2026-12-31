"""Reusable Blender 5.3 rigged-character normalization, bone-keying & PBR repair helpers.

Keeps ``blender_utils.py`` untouched (near SLOC cap). Supports Mixamo/RPM rigs:
- Scale baking to ``[1, 1, 1]`` on Armature + Mesh
- Facing ``+Y`` in Blender (exports as game forward ``-Z`` under ``export_yup=True``)
- Exact sole grounding at ``Z = 0.0`` (exports as ``minY = 0.0``)
- Shared world-space rotation to parent-bone-local quaternion keyframing
- Mixamo PBR metallic/roughness/AO ORM packing & ``glTF Material Output`` occlusion wiring
"""

from __future__ import annotations

import math
from collections.abc import Iterable

import bpy
from mathutils import Matrix, Vector

from lib.pbr_materials import ensure_node_tree, wire_gltf_occlusion


def find_armature(objs: Iterable[bpy.types.Object]) -> bpy.types.Object | None:
    """Return the first ARMATURE object in ``objs``."""
    return next((o for o in objs if o.type == "ARMATURE"), None)


def find_meshes_for_armature(arm_obj: bpy.types.Object) -> list[bpy.types.Object]:
    """Return mesh objects parented to or deformed by ``arm_obj``."""
    out: list[bpy.types.Object] = []
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        if o.parent == arm_obj or any(m.type == "ARMATURE" and m.object == arm_obj for m in o.modifiers):
            out.append(o)
    return out


def evaluated_mesh_bounds(objs: Iterable[bpy.types.Object]) -> tuple[Vector, Vector]:
    """Compute world-space min/max bounds of evaluated mesh vertices (after modifiers/pose)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    found = False
    for obj in objs:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        try:
            mw = eval_obj.matrix_world
            for v in me.vertices:
                p = mw @ v.co
                found = True
                if p.x < mn.x:
                    mn.x = p.x
                if p.y < mn.y:
                    mn.y = p.y
                if p.z < mn.z:
                    mn.z = p.z
                if p.x > mx.x:
                    mx.x = p.x
                if p.y > mx.y:
                    mx.y = p.y
                if p.z > mx.z:
                    mx.z = p.z
        finally:
            eval_obj.to_mesh_clear()
    if not found:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    return mn, mx


def _apply_object_transforms_safe(obj: bpy.types.Object, *, loc: bool = False, rot: bool = True, scale: bool = True) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=loc, rotation=rot, scale=scale)


def clear_pose(arm_obj: bpy.types.Object) -> None:
    """Reset all pose bones to identity rest transform."""
    for pb in arm_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def detect_character_facing_rot_z(arm_obj: bpy.types.Object) -> float:
    """Return Z rotation (radians) needed so the character faces ``+Y`` in Blender (``-Z`` in glTF)."""
    bpy.context.view_layer.update()
    mw = arm_obj.matrix_world

    def _bone_pos(*candidates: str) -> Vector | None:
        for name in candidates:
            b = arm_obj.data.bones.get(name)
            if b is not None:
                return mw @ b.head_local
        return None

    left = _bone_pos("mixamorig:LeftArm", "mixamorig:LeftShoulder", "LeftArm", "LeftUpperArm")
    right = _bone_pos("mixamorig:RightArm", "mixamorig:RightShoulder", "RightArm", "RightUpperArm")
    lfoot = _bone_pos("mixamorig:LeftToeBase", "LeftToeBase")
    lankle = _bone_pos("mixamorig:LeftFoot", "LeftFoot")
    if lfoot is not None and lankle is not None:
        fwd = Vector((lfoot.x - lankle.x, lfoot.y - lankle.y, 0.0))
        if fwd.length > 0.01:
            ang = math.atan2(fwd.y, fwd.x)
            return (math.pi * 0.5) - ang
    if left is not None and right is not None:
        lr = Vector((right.x - left.x, right.y - left.y, 0.0))
        if lr.length > 0.01:
            ang = math.atan2(lr.y, lr.x)
            return -ang
    return 0.0


def normalize_rigged_character(
    arm_obj: bpy.types.Object,
    meshes: list[bpy.types.Object],
    target_height: float = 1.70,
    rot_z_rad: float | None = None,
) -> float:
    """Bake scale to ``[1,1,1]``, orient facing ``+Y`` (exports ``-Z``), scale to ``target_height``, ground ``Z=0``."""
    # Remove any imported animation temporarily while baking rest transforms.
    if arm_obj.animation_data:
        arm_obj.animation_data.action = None
    clear_pose(arm_obj)

    # First apply existing armature + mesh scale/rotation so coordinates are in clean meters.
    _apply_object_transforms_safe(arm_obj, loc=False, rot=True, scale=True)
    for m in meshes:
        _apply_object_transforms_safe(m, loc=False, rot=True, scale=True)

    if rot_z_rad is None:
        rot_z_rad = detect_character_facing_rot_z(arm_obj)

    # Rotate in world Z to face +Y in Blender (exports as game forward -Z with export_yup=True).
    if abs(rot_z_rad) > 1e-4:
        rot_m = Matrix.Rotation(rot_z_rad, 4, "Z")
        arm_obj.matrix_world = rot_m @ arm_obj.matrix_world
        bpy.context.view_layer.update()
        _apply_object_transforms_safe(arm_obj, loc=False, rot=True, scale=False)
        for m in meshes:
            _apply_object_transforms_safe(m, loc=False, rot=True, scale=False)

    mn, mx = evaluated_mesh_bounds(meshes)
    cur_h = max(1e-4, mx.z - mn.z)
    scale_factor = target_height / cur_h
    arm_obj.scale = (scale_factor, scale_factor, scale_factor)
    bpy.context.view_layer.update()
    _apply_object_transforms_safe(arm_obj, loc=False, rot=True, scale=True)
    for m in meshes:
        _apply_object_transforms_safe(m, loc=False, rot=True, scale=True)

    # Clamp absurd Mixamo tail lengths left over from 0.01 cm-to-m imports without moving joint heads.
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for eb in arm_obj.data.edit_bones:
        d = eb.tail - eb.head
        if d.length > 0.65:
            eb.tail = eb.head + d.normalized() * 0.08
    bpy.ops.object.mode_set(mode="OBJECT")

    # Center X/Y at origin and seat soles flush at Z = 0.0.
    mn2, mx2 = evaluated_mesh_bounds(meshes)
    cx = (mn2.x + mx2.x) * 0.5
    cy = (mn2.y + mx2.y) * 0.5
    offset = Vector((-cx, -cy, -mn2.z))
    arm_obj.location += offset
    bpy.context.view_layer.update()
    _apply_object_transforms_safe(arm_obj, loc=True, rot=False, scale=False)
    for m in meshes:
        _apply_object_transforms_safe(m, loc=True, rot=False, scale=False)

    return scale_factor


def keyframe_world_bone_rot(
    arm_obj: bpy.types.Object,
    pb: bpy.types.PoseBone,
    target_rot_w_3x3: Matrix,
    head_w: Vector,
    frame: int,
    *,
    write_loc: bool = False,
) -> None:
    """Convert a world-space 3x3 bone rotation + head position to parent-local quaternion and keyframe."""
    mat_w = Matrix.Translation(head_w) @ target_rot_w_3x3.to_4x4()
    arm_local = arm_obj.matrix_world.inverted() @ mat_w
    if pb.parent is not None:
        rest_rel = pb.parent.bone.matrix_local.inverted() @ pb.bone.matrix_local
        basis = rest_rel.inverted() @ pb.parent.matrix.inverted() @ arm_local
    else:
        basis = pb.bone.matrix_local.inverted() @ arm_local
    pb.rotation_mode = "QUATERNION"
    q = basis.to_quaternion().normalized()
    if frame > 1 and pb.rotation_quaternion.dot(q) < 0.0:
        q = -q
    pb.rotation_quaternion = q
    pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
    if write_loc:
        pb.location = basis.to_translation()
        pb.keyframe_insert(data_path="location", frame=frame)


def push_action_to_nla(arm_obj: bpy.types.Object, action: bpy.types.Action) -> None:
    """Push an Action onto its own muted NLA track so glTF exports every clip by exact name."""
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = action.name
    strip = track.strips.new(action.name, int(round(action.frame_range[0])), action)
    strip.name = action.name
    track.mute = False


def repair_dielectric_pbr_orm(
    mat: bpy.types.Material,
    orm_image: bpy.types.Image,
    *,
    normal_image: bpy.types.Image | None = None,
    normal_strength: float = 0.85,
) -> bpy.types.Material:
    """Wire packed ORM (R=AO, G=Roughness, B=Metalness=0) + glTF Occlusion onto a material."""
    nt = ensure_node_tree(mat)
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    # Remove stale metallic/roughness links while preserving Base Color texture link.
    for sock_name in ("Metallic", "Roughness"):
        sock = bsdf.inputs.get(sock_name)
        if sock:
            for lnk in list(sock.links):
                nt.links.remove(lnk)

    orm_image.colorspace_settings.name = "Non-Color"
    tc = next((n for n in nt.nodes if n.type == "TEX_COORD"), None) or nt.nodes.new("ShaderNodeTexCoord")
    orm_node = nt.nodes.new("ShaderNodeTexImage")
    orm_node.image = orm_image
    nt.links.new(tc.outputs["UV"], orm_node.inputs["Vector"])

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(orm_node.outputs["Color"], sep.inputs["Color"])
    wire_gltf_occlusion(nt, sep.outputs["Red"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    if normal_image is not None:
        normal_image.colorspace_settings.name = "Non-Color"
        nor_sock = bsdf.inputs.get("Normal")
        if nor_sock:
            for lnk in list(nor_sock.links):
                nt.links.remove(lnk)
        nor_node = nt.nodes.new("ShaderNodeTexImage")
        nor_node.image = normal_image
        nt.links.new(tc.outputs["UV"], nor_node.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(nor_node.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat
