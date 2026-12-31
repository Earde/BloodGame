"""Blender 5.3 builder for the CC0 Poly Haven service pistol (weapon_pistol.glb).

Imports ``assets/sources/service_pistol/service_pistol_1k.gltf``, keeps the classic
walnut-grip variant (``pistol_a``, ``slide_a``, ``hammer_a``, ``trigger_a``) with a
seated ``magazine_empty`` flush in the magwell, orients the barrel along **+Y in
Blender** (``-Z`` in glTF with ``export_yup=True``), top/sights along **+Z**
(``+Y`` in glTF), places the palm grip center at ``(0, 0, 0)`` for ``RightHand``
attachment, rewires crisp ARM ``occlusionTexture`` via ``wire_gltf_occlusion``, and
exports a single ``weapon_pistol_body`` mesh (1 material, no ``COLOR_0``).
"""

from __future__ import annotations

import argparse
import math
import os
import sys
import bpy
import mathutils

try:
    import numpy as np
except ImportError:  # pragma: no cover - Blender 5.3 bundles numpy
    np = None  # type: ignore[assignment]

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.blender_utils import (  # noqa: E402
    SOURCES_DIR,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    downscale_scene_images,
    drop_unused_images,
    tri_count,
    world_bounds,
)
from lib.pbr_materials import ensure_node_tree, wire_gltf_occlusion  # noqa: E402

SOURCE_GLTF = os.path.join(SOURCES_DIR, "service_pistol", "service_pistol_1k.gltf")
KEEP_PARTS = (
    "service_pistol_pistol_a",
    "service_pistol_slide_a",
    "service_pistol_hammer_a",
    "service_pistol_trigger_a",
    "service_pistol_magazine_empty",
)
MAG_SEAT_OFFSET = mathutils.Vector((0.100, 0.0, -0.150))
SRGB_MIN = 38.0 / 255.0
SRGB_MAX = 230.0 / 255.0
AO_MIN = 0.14


def _read_pixels_rgb(img: bpy.types.Image):
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf, buf.reshape((h, w, 4))


def _clamp_pbr_maps(
    diff_img: bpy.types.Image,
    arm_img: bpy.types.Image,
) -> None:
    """Clamp dielectric albedo to sRGB [38, 230] and lift dead-zero AO crevices gently."""
    if np is None or diff_img.size[0] == 0 or arm_img.size[0] == 0:
        return
    a_buf, a_rgba = _read_pixels_rgb(arm_img)
    d_buf, d_rgba = _read_pixels_rgb(diff_img)

    if diff_img.size[:] == arm_img.size[:]:
        is_dielectric = a_rgba[:, :, 2] < 0.35
        rgb = d_rgba[:, :, :3]
        clamped = np.clip(rgb, SRGB_MIN, SRGB_MAX)
        # Keep metallic dark contrast while guaranteeing dielectric pixels stay in [38, 230] sRGB.
        d_rgba[:, :, :3] = np.where(is_dielectric[:, :, None], clamped, np.minimum(rgb, SRGB_MAX))
    else:
        d_rgba[:, :, :3] = np.clip(d_rgba[:, :, :3], SRGB_MIN, SRGB_MAX)
    diff_img.pixels.foreach_set(d_buf)
    diff_img.update()
    diff_img.pack()

    a_rgba[:, :, 0] = np.clip(a_rgba[:, :, 0], AO_MIN, 1.0)
    arm_img.pixels.foreach_set(a_buf)
    arm_img.update()
    arm_img.pack()


def _find_source_images(mat: bpy.types.Material) -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image]:
    tex_dir = os.path.join(SOURCES_DIR, "service_pistol", "textures")
    diff_path = os.path.join(tex_dir, "service_pistol_diff_1k.jpg")
    arm_path = os.path.join(tex_dir, "service_pistol_arm_1k.jpg")
    nor_path = os.path.join(tex_dir, "service_pistol_nor_gl_1k.jpg")

    diff_img = bpy.data.images.load(diff_path, check_existing=True)
    arm_img = bpy.data.images.load(arm_path, check_existing=True)
    nor_img = bpy.data.images.load(nor_path, check_existing=True)
    if mat.node_tree is not None:
        for n in mat.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image is not None:
                nm = n.image.name.lower()
                if "diff" in nm:
                    diff_img = n.image
                elif "arm" in nm or "metal" in nm or "rough" in nm:
                    arm_img = n.image
                elif "nor" in nm:
                    nor_img = n.image
    return diff_img, arm_img, nor_img


def _rebuild_pistol_material(src_mat: bpy.types.Material) -> bpy.types.Material:
    diff_img, arm_img, nor_img = _find_source_images(src_mat)
    diff_img.name = "weapon_pistol_diff"
    arm_img.name = "weapon_pistol_arm"
    nor_img.name = "weapon_pistol_nor"
    diff_img.colorspace_settings.name = "sRGB"
    arm_img.colorspace_settings.name = "Non-Color"
    nor_img.colorspace_settings.name = "Non-Color"

    _clamp_pbr_maps(diff_img, arm_img)
    nor_img.pack()

    mat = src_mat
    mat.name = "weapon_pistol_mat"
    mat.use_backface_culling = False
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = 1.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")

    diff_n = nt.nodes.new("ShaderNodeTexImage")
    diff_n.image = diff_img
    nt.links.new(tc.outputs["UV"], diff_n.inputs["Vector"])
    nt.links.new(diff_n.outputs["Color"], bsdf.inputs["Base Color"])

    arm_n = nt.nodes.new("ShaderNodeTexImage")
    arm_n.image = arm_img
    nt.links.new(tc.outputs["UV"], arm_n.inputs["Vector"])
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(arm_n.outputs["Color"], sep.inputs["Color"])
    wire_gltf_occlusion(nt, sep.outputs["Red"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nor_n = nt.nodes.new("ShaderNodeTexImage")
    nor_n.image = nor_img
    nt.links.new(tc.outputs["UV"], nor_n.inputs["Vector"])
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(nor_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def _compute_grip_center(pistol_obj: bpy.types.Object) -> mathutils.Vector:
    """Compute palm grip center on pistol_a (before rotating +X barrel to +Y)."""
    pts = [pistol_obj.matrix_world @ v.co for v in pistol_obj.data.vertices]
    shaft = [v for v in pts if -0.045 <= v.z <= 0.015 and -0.040 <= v.x <= 0.020]
    if not shaft:
        return mathutils.Vector((-0.011, 0.0, -0.010))
    cx = (min(v.x for v in shaft) + max(v.x for v in shaft)) * 0.5
    cy = (min(v.y for v in shaft) + max(v.y for v in shaft)) * 0.5
    cz = (min(v.z for v in shaft) + max(v.z for v in shaft)) * 0.5
    return mathutils.Vector((cx, cy, cz))


def build_weapon_pistol(out_dir: str) -> None:
    """Build and export ``weapon_pistol.glb`` (+ LOD1) into ``out_dir``."""
    if not os.path.exists(SOURCE_GLTF):
        raise FileNotFoundError(f"Missing source pistol glTF: {SOURCE_GLTF}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLTF)

    kept: list[bpy.types.Object] = []
    for obj in list(bpy.context.scene.objects):
        if obj.type == "MESH" and obj.name in KEEP_PARTS:
            kept.append(obj)
        else:
            bpy.data.objects.remove(obj, do_unlink=True)

    missing = [n for n in KEEP_PARTS if not any(o.name == n for o in kept)]
    if missing:
        raise RuntimeError(f"Missing expected service_pistol nodes: {missing}")

    apply_transform_and_unparent(kept)

    mag_obj = bpy.data.objects["service_pistol_magazine_empty"]
    mag_obj.data.transform(mathutils.Matrix.Translation(MAG_SEAT_OFFSET))
    mag_obj.data.update()

    pistol_obj = bpy.data.objects["service_pistol_pistol_a"]
    grip_center = _compute_grip_center(pistol_obj)
    # Translate grip center to origin, then rotate +90 deg around Z so +X barrel -> +Y (glTF -Z).
    orient_xf = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Z") @ mathutils.Matrix.Translation(-grip_center)
    for obj in kept:
        obj.data.transform(orient_xf)
        obj.data.update()

    src_mat = pistol_obj.data.materials[0]
    pistol_mat = _rebuild_pistol_material(src_mat)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in kept:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = pistol_obj
    bpy.ops.object.join()

    body = bpy.context.view_layer.objects.active
    body.name = "weapon_pistol_body"
    body.data.name = "weapon_pistol_body"
    body.data.materials.clear()
    body.data.materials.append(pistol_mat)
    decimate_object(body, 3600, preserve_sharp=True)
    while len(body.data.color_attributes) > 0:
        body.data.color_attributes.remove(body.data.color_attributes[0])
    body.location = (0.0, 0.0, 0.0)
    body.rotation_euler = (0.0, 0.0, 0.0)
    body.scale = (1.0, 1.0, 1.0)
    body.data.update()

    downscale_scene_images(512)
    drop_unused_images()
    try:
        bpy.ops.file.pack_all()
    except RuntimeError:
        pass

    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "weapon_pistol.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_vertex_color="NONE",
        export_materials="EXPORT",
        export_image_format="AUTO",
    )

    bmin, bmax = world_bounds([body])
    size = os.path.getsize(out_path)
    tris = tri_count(body)
    print(
        f"EXPORTED weapon_pistol.glb | {size:,} bytes | {tris:,} tris | "
        f"grip_src={[round(c, 4) for c in grip_center]} | "
        f"min={[round(x, 4) for x in bmin]} max={[round(x, 4) for x in bmax]}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build weapon_pistol.glb from Poly Haven service_pistol")
    parser.add_argument(
        "--out-dir",
        default=os.path.join(_SCRIPTS_DIR, "..", "..", "web", "public", "assets"),
        help="Output directory for weapon_pistol.glb",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_weapon_pistol(os.path.abspath(args.out_dir))
