"""Modular Blender 5.3 builder for Vice Coast reinforced security door (security_door.glb)."""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import mathutils

SCRIPT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if SCRIPT_ROOT not in sys.path:
    sys.path.insert(0, SCRIPT_ROOT)

from lib.blender_utils import (
    REPO_ROOT,
    TEX_DIR,
    apply_bevel_and_weighted_normals,
    apply_box_uv,
    bake_ao_cavity_height_vcol,
    clear_scene,
    decimate_object,
    downscale_scene_images,
    drop_unused_images,
    export_glb,
    hex_to_linear,
    make_beveled_box,
    mesh_objs,
    world_bounds,
)
from lib.pbr_materials import (
    ensure_node_tree,
    make_emissive_mat,
    make_satin_alloy_mat,
    wire_gltf_occlusion,
)
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png
from slices.interactions.security_door_parts import (
    DOOR_H,
    DOOR_T,
    DOOR_W,
    HALF_T,
    MAT_IDX_BRASS,
    MAT_IDX_GUNMETAL,
    MAT_IDX_STEEL,
    add_bolt,
    add_cylinder,
    add_hinges,
    add_lever_and_lock_plate,
    add_louver_vent,
    make_bmesh_beveled_box,
    sweep_tube,
)

try:
    import numpy as np
except ImportError:  # pragma: no cover - Blender 5.3 bundles numpy
    np = None  # type: ignore[assignment]


def _build_recolored_steel_material() -> bpy.types.Material:
    """Build clean brushed Vice Coast slate-blue steel PBR material at 512x512."""
    tex_folder = os.path.join(TEX_DIR, "rusty_painted_metal")
    diff_path = os.path.join(tex_folder, "rusty_painted_metal_diffuse_1k.jpg")
    nor_path = os.path.join(tex_folder, "rusty_painted_metal_nor_gl_1k.png")
    arm_path = os.path.join(tex_folder, "rusty_painted_metal_arm_1k.jpg")
    for p in (diff_path, nor_path, arm_path):
        if not os.path.exists(p):
            raise FileNotFoundError(f"Missing required CC0 texture: {p}")

    diff_np = load_image_np(diff_path, colorspace="sRGB", scale_dim=512, channels=3)
    arm_np = load_image_np(arm_path, colorspace="Non-Color", scale_dim=512, channels=3)
    nor_np = load_image_np(nor_path, colorspace="Non-Color", scale_dim=512, channels=3)

    if np is not None:
        lum = 0.2126 * diff_np[:, :, 0] + 0.7152 * diff_np[:, :, 1] + 0.0722 * diff_np[:, :, 2]
        paint_mask = np.clip((lum - 0.14) / 0.28, 0.0, 1.0)
        red_excess = np.clip((diff_np[:, :, 0] - diff_np[:, :, 2]) * 1.15, 0.0, 1.0)
        wear_mask = np.clip((1.0 - paint_mask) * 0.45 + red_excess * (1.0 - paint_mask) * 0.35, 0.0, 1.0)
        wear_soft = wear_mask * 0.16

        slate_base = hex_rgb_srgb("#466074")[None, None, :]
        slate_light = hex_rgb_srgb("#5e7a8e")[None, None, :]
        wear_tint = hex_rgb_srgb("#6d635a")[None, None, :]

        # Suppress harsh vertical rust drips in both albedo and roughness while keeping brushed variation.
        row_mean = np.mean(lum, axis=0, keepdims=True)
        lum_de_striped = lum - (row_mean - float(np.mean(lum))) * 0.85
        lum_soft = 0.40 + (lum_de_striped - float(np.mean(lum_de_striped))) * 0.30
        tone = np.clip((lum_soft - 0.24) / 0.32, 0.0, 1.0)[:, :, None]

        rng = np.random.default_rng(42)
        h, w = lum.shape
        grain = rng.normal(0.0, 0.010, (h, w)).astype(np.float32)
        grain_brushed = (grain + np.roll(grain, 1, axis=1) + np.roll(grain, -1, axis=1))[:, :, None] / 3.0

        painted_rgb = slate_base * (0.88 + 0.24 * tone) + (slate_light - slate_base) * (tone * 0.48) + grain_brushed
        wear_rgb = wear_tint * (0.82 + 0.32 * np.clip(lum_soft / 0.40, 0.0, 1.0)[:, :, None])
        recolored = painted_rgb * (1.0 - wear_soft[:, :, None]) + wear_rgb * wear_soft[:, :, None]
        recolored = np.clip(recolored, 44.0 / 255.0, 224.0 / 255.0)

        rough_raw = arm_np[:, :, 1]
        rough_col_mean = np.mean(rough_raw, axis=0, keepdims=True)
        rough_de_striped = rough_raw - (rough_col_mean - float(np.mean(rough_raw))) * 0.85

        arm_out = arm_np.copy()
        arm_out[:, :, 0] = np.clip(0.58 + arm_np[:, :, 0] * 0.42, 0.54, 1.0)
        arm_out[:, :, 1] = np.clip(0.34 + rough_de_striped * 0.26 + wear_soft * 0.26, 0.32, 0.68)
        arm_out[:, :, 2] = np.clip(0.46 * (1.0 - wear_soft) + 0.14 * wear_soft, 0.18, 0.54)

        nor_out = nor_np.copy()
        nor_out[:, :, 0] = np.clip(0.5 + (nor_np[:, :, 0] - np.mean(nor_np[:, :, 0], axis=0, keepdims=True)) * 0.55, 0.0, 1.0)
        nor_out[:, :, 1] = np.clip(0.5 + (nor_np[:, :, 1] - 0.5) * 0.70, 0.0, 1.0)
    else:  # pragma: no cover
        recolored, arm_out, nor_out = diff_np, arm_np, nor_np

    diff_img = pack_rgb_png("security_door_steel_diffuse", recolored, colorspace="sRGB", verify=True)
    arm_img = pack_rgb_png("security_door_steel_arm", arm_out, colorspace="Non-Color", verify=True)
    nor_img = pack_rgb_png("security_door_steel_nor_gl", nor_out, colorspace="Non-Color", verify=True)

    mat = bpy.data.materials.new(name="door_steel_pbr")
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = 1.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.0, 1.0, 1.0)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    diff_node = nt.nodes.new("ShaderNodeTexImage"); diff_node.image = diff_img
    nt.links.new(mapping.outputs["Vector"], diff_node.inputs["Vector"])
    nt.links.new(diff_node.outputs["Color"], bsdf.inputs["Base Color"])

    arm_node = nt.nodes.new("ShaderNodeTexImage"); arm_node.image = arm_img
    nt.links.new(mapping.outputs["Vector"], arm_node.inputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(arm_node.outputs["Color"], sep.inputs["Color"])
    wire_gltf_occlusion(nt, sep.outputs["Red"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nor_node = nt.nodes.new("ShaderNodeTexImage"); nor_node.image = nor_img
    nt.links.new(mapping.outputs["Vector"], nor_node.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap"); nmap.inputs["Strength"].default_value = 0.28
    nt.links.new(nor_node.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _build_materials() -> tuple[bpy.types.Material, bpy.types.Material, bpy.types.Material, bpy.types.Material]:
    return (
        _build_recolored_steel_material(),
        make_satin_alloy_mat("door_gunmetal", hex_to_linear("#434a52"), roughness=0.30, metallic=0.88),
        make_satin_alloy_mat("door_brass", hex_to_linear("#d2a648"), roughness=0.22, metallic=0.92),
        make_emissive_mat("door_keypad_led", hex_to_linear("#ff0000"), roughness=0.14, emission_color=hex_to_linear("#ff0000"), emission_strength=2.35, metallic=0.0),
    )


def _finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    materials: list[bpy.types.Material],
    uv_scale: float = 0.55,
    ao_samples: int = 12,
    ao_distance: float = 0.45,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for m in materials:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, segments=1, angle_deg=35.0, weight=65)
    bake_ao_cavity_height_vcol(obj, samples=ao_samples, attr_name="Col", distance=ao_distance)
    return obj


def _build_door_panel(materials: list[bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()
    make_bmesh_beveled_box(bm, (DOOR_W * 0.5, 0.0, DOOR_H * 0.5), (DOOR_W, 0.056, DOOR_H), bevel_width=0.008, segments=1, mat_idx=MAT_IDX_STEEL)

    for face_sign in (-1.0, 1.0):
        fy, fd = face_sign * 0.033, 0.014
        make_bmesh_beveled_box(bm, (0.070, fy, DOOR_H * 0.5), (0.140, fd, DOOR_H), bevel_width=0.005, segments=1, mat_idx=MAT_IDX_STEEL)
        make_bmesh_beveled_box(bm, (DOOR_W - 0.070, fy, DOOR_H * 0.5), (0.140, fd, DOOR_H), bevel_width=0.005, segments=1, mat_idx=MAT_IDX_STEEL)
        make_bmesh_beveled_box(bm, (DOOR_W * 0.5, fy, DOOR_H - 0.080), (DOOR_W - 0.26, fd, 0.160), bevel_width=0.005, segments=1, mat_idx=MAT_IDX_STEEL)
        make_bmesh_beveled_box(bm, (DOOR_W * 0.5, fy, 1.51), (DOOR_W - 0.26, fd, 0.110), bevel_width=0.005, segments=1, mat_idx=MAT_IDX_STEEL)
        make_bmesh_beveled_box(bm, (DOOR_W * 0.5, fy, 0.80), (DOOR_W - 0.26, fd, 0.120), bevel_width=0.005, segments=1, mat_idx=MAT_IDX_STEEL)
        # Horizontal reinforcement ribs cleanly proud (+0.009 m over previous 0.0375 m -> 0.0465 m)
        # Back face at +/-0.0265 stays buried 1.5 mm inside the +/-0.028 slab (zero coplanar faces).
        for rz in (1.70, 1.84, 1.98):
            make_bmesh_beveled_box(bm, (0.68, face_sign * 0.0365, rz), (0.94, 0.020, 0.042), bevel_width=0.0035, segments=1, mat_idx=MAT_IDX_STEEL)
        mid_cx, mid_w = (0.57, 0.72) if face_sign > 0 else (0.60, 0.78)
        for rz in (1.00, 1.15, 1.30):
            make_bmesh_beveled_box(bm, (mid_cx, face_sign * 0.0365, rz), (mid_w, 0.020, 0.044), bevel_width=0.0035, segments=1, mat_idx=MAT_IDX_STEEL)
        add_louver_vent(bm, face_sign)
        for gx, gz in ((0.08, 2.13), (1.28, 2.13)):
            make_bmesh_beveled_box(bm, (gx, face_sign * (HALF_T + 0.0025), gz), (0.11, 0.009, 0.11), bevel_width=0.002, segments=1, mat_idx=MAT_IDX_GUNMETAL)
            add_bolt(bm, gx - 0.032, face_sign * (HALF_T + 0.007), gz - 0.032, face_sign, 0.007, 0.006)
            add_bolt(bm, gx + 0.032, face_sign * (HALF_T + 0.007), gz + 0.032, face_sign, 0.007, 0.006)
        for rz in (0.64, 0.80, 1.51, 1.76, 1.96):
            add_bolt(bm, 0.068, face_sign * HALF_T, rz, face_sign, radius=0.007, depth=0.0065)
            add_bolt(bm, DOOR_W - 0.068, face_sign * HALF_T, rz, face_sign, radius=0.007, depth=0.0065)
        for rx in (0.34, 0.68, 1.02):
            for rz in (2.14, 1.51, 0.80):
                add_bolt(bm, rx, face_sign * HALF_T, rz, face_sign, radius=0.007, depth=0.0065)

    make_bmesh_beveled_box(bm, (DOOR_W * 0.5, 0.0, 0.090), (DOOR_W, DOOR_T + 0.008, 0.180), bevel_width=0.004, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    for face_sign in (-1.0, 1.0):
        for rx in (0.16, 0.42, 0.68, 0.94, 1.20):
            add_bolt(bm, rx, face_sign * (HALF_T + 0.004), 0.145, face_sign, radius=0.007, depth=0.006)
            add_bolt(bm, rx, face_sign * (HALF_T + 0.004), 0.038, face_sign, radius=0.007, depth=0.006)

    rot_y = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    for face_sign in (-1.0, 1.0):
        add_cylinder(bm, (0.68, face_sign * (HALF_T + 0.004), 1.51), radius=0.017, depth=0.010, segments=16, mat_idx=MAT_IDX_BRASS, rot=rot_y)
        add_cylinder(bm, (0.68, face_sign * (HALF_T + 0.0075), 1.51), radius=0.008, depth=0.005, segments=12, mat_idx=MAT_IDX_GUNMETAL, rot=rot_y)

    add_hinges(bm)
    add_lever_and_lock_plate(bm)
    return _finalize_mesh("door_panel", bm, materials, uv_scale=0.58, ao_samples=12, ao_distance=0.45)


def _build_door_padlock(materials: list[bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()
    px, py, pz = 1.20, 0.076, 1.050
    make_bmesh_beveled_box(bm, (px + 0.032, 0.054, pz + 0.036), (0.120, 0.010, 0.054), bevel_width=0.003, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    add_bolt(bm, px + 0.068, 0.059, pz + 0.050, 1.0, radius=0.006, depth=0.006)
    add_bolt(bm, px + 0.068, 0.059, pz + 0.022, 1.0, radius=0.006, depth=0.006)
    staple_pts = [
        mathutils.Vector((px, 0.052, pz + 0.024)), mathutils.Vector((px, 0.078, pz + 0.024)),
        mathutils.Vector((px, 0.088, pz + 0.036)), mathutils.Vector((px, 0.078, pz + 0.048)),
        mathutils.Vector((px, 0.052, pz + 0.048)),
    ]
    sweep_tube(bm, staple_pts, radius=0.0065, radial_segs=10, mat_idx=MAT_IDX_GUNMETAL)
    body_z = pz - 0.040
    make_bmesh_beveled_box(bm, (px, py + 0.004, body_z), (0.082, 0.038, 0.084), bevel_width=0.008, segments=2, mat_idx=MAT_IDX_BRASS)
    for dz in (-0.022, 0.0, 0.022):
        make_bmesh_beveled_box(bm, (px, py + 0.004, body_z + dz), (0.086, 0.032, 0.007), bevel_width=0.0015, segments=1, mat_idx=MAT_IDX_BRASS)
    for dx in (-0.023, 0.023):
        add_cylinder(bm, (px + dx, py + 0.004, body_z + 0.042), radius=0.0115, depth=0.010, segments=12, mat_idx=MAT_IDX_BRASS)
    rot_y = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    add_cylinder(bm, (px, py + 0.0235, body_z - 0.008), radius=0.0115, depth=0.004, segments=12, mat_idx=MAT_IDX_GUNMETAL, rot=rot_y)
    make_bmesh_beveled_box(bm, (px, py + 0.0255, body_z - 0.008), (0.0045, 0.003, 0.014), bevel_width=0.0008, segments=1, mat_idx=MAT_IDX_GUNMETAL)
    arch_center_z, arch_r = pz + 0.036, 0.023
    shackle_pts = [mathutils.Vector((px - arch_r, py + 0.004, body_z + 0.034)), mathutils.Vector((px - arch_r, py + 0.004, arch_center_z))]
    for i in range(1, 14):
        ang = math.pi - (math.pi * i / 14.0)
        shackle_pts.append(mathutils.Vector((px + math.cos(ang) * arch_r, py + 0.004, arch_center_z + math.sin(ang) * arch_r)))
    shackle_pts.extend([mathutils.Vector((px + arch_r, py + 0.004, arch_center_z)), mathutils.Vector((px + arch_r, py + 0.004, body_z + 0.034))])
    sweep_tube(bm, shackle_pts, radius=0.0072, radial_segs=12, mat_idx=MAT_IDX_GUNMETAL)
    return _finalize_mesh("door_padlock", bm, materials, uv_scale=2.4, ao_samples=12, ao_distance=0.14)


def _build_keypad_led(led_mat: bpy.types.Material) -> bpy.types.Object:
    obj = make_beveled_box("door_keypad_led", size=(0.11, 0.018, 0.028), loc=(1.16, 0.065, 1.28), bevel_width=0.003, segments=1, mat=led_mat)
    bm = bmesh.new(); bm.from_mesh(obj.data); apply_box_uv(bm, scale=6.0); bm.to_mesh(obj.data); bm.free()
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.06)
    return obj


def build_security_door(out_dir: str) -> None:
    """Build and export Vice Coast reinforced security door GLB with hinge pivot at (0,0,0)."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    steel_mat, gunmetal_mat, brass_mat, led_mat = _build_materials()
    shared_mats = [steel_mat, gunmetal_mat, brass_mat]
    panel = _build_door_panel(shared_mats)
    padlock = _build_door_padlock(shared_mats)
    decimate_object(panel, 1800, preserve_sharp=True)
    decimate_object(padlock, 700, preserve_sharp=True)
    _build_keypad_led(led_mat)

    objs = mesh_objs()
    bmin, bmax = world_bounds(objs)
    if abs(bmin[2]) > 1e-4:
        shift = mathutils.Matrix.Translation((0.0, 0.0, -bmin[2]))
        for o in objs:
            o.data.transform(shift); o.data.update()
        bmin, bmax = world_bounds(objs)
    drop_unused_images()
    downscale_scene_images(512)
    export_glb(os.path.join(out_dir, "security_door.glb"))
    print(f"SECURITY_DOOR PIVOT CHECK: X=[{bmin[0]:.3f}, {bmax[0]:.3f}] Y=[{bmin[1]:.3f}, {bmax[1]:.3f}] Z=[{bmin[2]:.3f}, {bmax[2]:.3f}]")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    build_security_door(_parse_args().out_dir)
