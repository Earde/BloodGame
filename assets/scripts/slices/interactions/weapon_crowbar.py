"""Standalone Blender 5.3 builder for the held crowbar weapon (weapon_crowbar.glb).

Imports Poly Haven CC0 ``crowbar_01_1k.gltf``, orients the long shaft forward
along ``+Y`` in Blender (``-Z`` in glTF) with the hooked pry claw leading,
centers the lower-third handle grip region on ``(0, 0, 0)``, preserves the
weathered steel PBR scan with packed ARM occlusion wired for glTF export, and
exports ``<out_dir>/weapon_crowbar.glb``.
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
import mathutils

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.blender_utils import (
    SOURCES_DIR,
    apply_transform_and_unparent,
    clear_scene,
    downscale_scene_images,
    drop_unused_images,
    export_glb,
    mesh_objs,
)
from lib.pbr_materials import (
    ensure_node_tree,
    wire_gltf_occlusion,
)
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png

try:
    import numpy as np
except ImportError:  # pragma: no cover - Blender 5.3 bundles numpy
    np = None  # type: ignore[assignment]

ASSET_FILENAME = "weapon_crowbar.glb"
MESH_NAME = "weapon_crowbar_body"
SOURCE_GLTF = os.path.join(SOURCES_DIR, "crowbar_01", "crowbar_01_1k.gltf")
SOURCE_TEX_DIR = os.path.join(SOURCES_DIR, "crowbar_01", "textures")


def _build_crowbar_material() -> bpy.types.Material:
    diff_path = os.path.join(SOURCE_TEX_DIR, "crowbar_01_diff_1k.jpg")
    nor_path = os.path.join(SOURCE_TEX_DIR, "crowbar_01_nor_gl_1k.jpg")
    arm_path = os.path.join(SOURCE_TEX_DIR, "crowbar_01_arm_1k.jpg")
    for path in (diff_path, nor_path, arm_path):
        if not os.path.isfile(path):
            raise FileNotFoundError(f"Missing crowbar source texture: {path}")

    diff_np = load_image_np(diff_path, colorspace="sRGB", scale_dim=512, channels=3)
    arm_np = load_image_np(arm_path, colorspace="Non-Color", scale_dim=512, channels=3)
    nor_np = load_image_np(nor_path, colorspace="Non-Color", scale_dim=512, channels=3)

    if np is not None:
        h, w = diff_np.shape[:2]
        lum = 0.2126 * diff_np[:, :, 0] + 0.7152 * diff_np[:, :, 1] + 0.0722 * diff_np[:, :, 2]
        metal_raw = arm_np[:, :, 2]
        rough_raw = arm_np[:, :, 1]

        # UV-space wear bias: crowbar_01 maps straight shaft to u<0.19, neck to u~0.20..0.38,
        # chisel end to u~0.39..0.62 v<0.23, and hooked pry claw to u~0.64..0.98 v<0.26.
        # Note: load_image_np stores row 0 at bottom (v=0).
        v_grid = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
        u_grid = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
        bare_from_arm = np.clip((metal_raw - 0.30) / 0.42, 0.0, 1.0)
        # Keep paint chipped organically along the heel and worn bare on working tips.
        tip_zone = np.clip((u_grid - 0.36) / 0.10, 0.0, 1.0) * np.clip((0.18 - v_grid) / 0.12, 0.0, 1.0)
        paint_mask = np.clip(1.0 - np.maximum(bare_from_arm * 0.92, tip_zone * 0.96), 0.0, 1.0)
        paint_w = paint_mask[:, :, None]

        # Saturated Vice Coast painted red steel (#ba322e) modulated by CC0 luminosity/grain.
        red_base = hex_rgb_srgb("#ba322e")[None, None, :]
        red_hi = hex_rgb_srgb("#c93832")[None, None, :]
        tone = np.clip((lum - 0.14) / 0.28, 0.0, 1.0)[:, :, None]
        red_painted = np.clip(
            red_base * (0.74 + 0.36 * tone) + (red_hi - red_base) * (np.clip(tone - 0.60, 0.0, 1.0) * 0.45),
            0.10,
            0.84,
        )

        # Worn bare-metal steel preserving CC0 surface patina on pry claw and chisel ends.
        steel_tint = hex_rgb_srgb("#adb2b8")[None, None, :]
        steel_val = np.clip(lum / 0.44, 0.0, 1.20)[:, :, None]
        bare_steel = np.clip(
            0.55 * (steel_tint * (0.68 + 0.52 * steel_val)) + 0.45 * np.clip(diff_np * 1.22, 0.08, 0.92),
            0.10,
            0.90,
        )

        diff_out = np.clip(red_painted * paint_w + bare_steel * (1.0 - paint_w), 0.08, 0.90)

        arm_out = arm_np.copy()
        arm_out[:, :, 0] = np.clip(0.55 + arm_np[:, :, 0] * 0.45, 0.50, 1.0)
        # Satin enamel roughness ~0.44 on painted shaft; varied metallic sheen on bare steel tips.
        rough_painted = np.clip(0.36 + rough_raw * 0.12, 0.37, 0.52)
        rough_bare = np.clip(0.22 + rough_raw * 0.30, 0.20, 0.60)
        arm_out[:, :, 1] = rough_painted * paint_mask + rough_bare * (1.0 - paint_mask)
        # True dielectric enamel (0.04) keeps red deeply saturated under warm sunlight.
        metal_painted = 0.04
        metal_bare = np.clip(0.84 + 0.12 * np.clip(lum / 0.45, 0.0, 1.0), 0.80, 0.96)
        arm_out[:, :, 2] = metal_painted * paint_mask + metal_bare * (1.0 - paint_mask)
        nor_out = nor_np
    else:  # pragma: no cover
        diff_out, arm_out, nor_out = diff_np, arm_np, nor_np

    # flip_y=True preserves exact bottom-up UV orientation from load_image_np.
    diff_img = pack_rgb_png("weapon_crowbar_diff", diff_out, colorspace="sRGB", flip_y=True, verify=True)
    arm_img = pack_rgb_png("weapon_crowbar_arm", arm_out, colorspace="Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("weapon_crowbar_nor_gl", nor_out, colorspace="Non-Color", flip_y=True, verify=True)

    mat = bpy.data.materials.new(name="weapon_crowbar_mat")
    mat.use_backface_culling = False
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    # Explicit 1.0 scalar guards so glTF exporter multiplies ORM channels cleanly.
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
    nmap = nt.nodes.new("ShaderNodeNormalMap"); nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(nor_node.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _orient_and_center_grip(obj: bpy.types.Object) -> None:
    """Align shaft along +Y (hooked pry claw forward, curve +Z) with grip at (0, 0, 0)."""
    # Imported glTF Y-up (+Y hook end, +Z hook bend) maps to Blender Z-up (+Z hook end, -Y bend).
    # Rotate -90 deg around X so +Z -> +Y (forward, glTF -Z) and -Y -> +Z (upward claw arc).
    rot = mathutils.Matrix.Rotation(-math.pi * 0.5, 4, "X")
    obj.data.transform(rot)
    obj.data.update()

    ys = [v.co.y for v in obj.data.vertices]
    y_min, y_max = min(ys), max(ys)
    length = max(1e-5, y_max - y_min)

    # Sample middle straight shaft section to center X/Z on the handle bar (not the hook bbox).
    mid_lo = y_min + length * 0.25
    mid_hi = y_min + length * 0.70
    shaft_verts = [v.co for v in obj.data.vertices if mid_lo <= v.co.y <= mid_hi]
    if shaft_verts:
        cx = (min(p.x for p in shaft_verts) + max(p.x for p in shaft_verts)) * 0.5
        cz = (min(p.z for p in shaft_verts) + max(p.z for p in shaft_verts)) * 0.5
    else:
        xs = [v.co.x for v in obj.data.vertices]
        zs = [v.co.z for v in obj.data.vertices]
        cx = (min(xs) + max(xs)) * 0.5
        cz = (min(zs) + max(zs)) * 0.5

    # Place lower-third grip region (30% up from chisel tail) at origin Y=0.
    grip_y = y_min + length * 0.30
    shift = mathutils.Matrix.Translation((-cx, -grip_y, -cz))
    obj.data.transform(shift)
    obj.data.update()


def build_weapon_crowbar(out_dir: str) -> None:
    if not os.path.isfile(SOURCE_GLTF):
        raise FileNotFoundError(f"Missing crowbar source glTF: {SOURCE_GLTF}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLTF)

    objs = mesh_objs()
    if not objs:
        raise RuntimeError(f"No mesh objects imported from {SOURCE_GLTF}")

    apply_transform_and_unparent(objs)
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()

    crowbar = bpy.context.view_layer.objects.active
    crowbar.name = MESH_NAME
    crowbar.data.name = MESH_NAME

    _orient_and_center_grip(crowbar)

    if not crowbar.data.uv_layers:
        raise RuntimeError("Imported crowbar mesh is missing UV coordinates")

    mat = _build_crowbar_material()
    crowbar.data.materials.clear()
    crowbar.data.materials.append(mat)
    for poly in crowbar.data.polygons:
        poly.use_smooth = True

    drop_unused_images()
    for m in list(bpy.data.materials):
        if m.users == 0:
            bpy.data.materials.remove(m)
    downscale_scene_images(512)

    out_path = os.path.join(os.path.abspath(out_dir), ASSET_FILENAME)
    export_glb(out_path, textures_max=False, export_vertex_color="NONE")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build weapon_crowbar.glb via Blender 5.3")
    parser.add_argument(
        "--out-dir",
        default=os.path.abspath(os.path.join(_SCRIPTS_DIR, "..", "..", "web", "public", "assets")),
        help="Output directory for weapon_crowbar.glb",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_weapon_crowbar(args.out_dir)
