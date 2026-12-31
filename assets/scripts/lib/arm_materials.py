"""Reusable Blender 5.3 ARM-occluded texture packing, normal clamping, and vertex-color helpers."""

from __future__ import annotations

import os
import tempfile

import bpy
import numpy as np

from lib.pbr_materials import ensure_node_tree, wire_gltf_occlusion

SRGB_MIN = 38.0 / 255.0
SRGB_MAX = 230.0 / 255.0


def clamp_dielectric_srgb(rgb: np.ndarray, lo: float = SRGB_MIN, hi: float = SRGB_MAX) -> np.ndarray:
    """Keep dielectric sRGB luminance strictly inside canonical [38, 230]."""
    clipped = np.clip(rgb, 0.0, hi)
    luma = 0.2126 * clipped[:, :, 0] + 0.7152 * clipped[:, :, 1] + 0.0722 * clipped[:, :, 2]
    gain = np.where((luma < lo) & (luma > 1e-4), lo / np.maximum(luma, 1e-4), 1.0)
    return np.clip(clipped * gain[:, :, None], 0.0, hi).astype(np.float32)


def clamp_nor_gl(nor: np.ndarray, min_z: float = 0.65) -> np.ndarray:
    """Normalize OpenGL tangent-space normal map with strong positive Z (blue mean > 200)."""
    vec = nor * 2.0 - 1.0
    vec[:, :, 2] = np.maximum(vec[:, :, 2], min_z)
    inv_len = 1.0 / np.maximum(np.linalg.norm(vec, axis=2, keepdims=True), 1e-5)
    return np.clip(vec * inv_len * 0.5 + 0.5, 0.0, 1.0).astype(np.float32)


def pack_jpeg_image(
    name: str,
    rgb: np.ndarray,
    colorspace: str = "sRGB",
    quality: int = 86,
) -> bpy.types.Image:
    """Encode float32 (H, W, 3) array via Blender as compact JPEG and pack into the GLB."""
    h, w, _ = rgb.shape
    tmp = bpy.data.images.new(name=f"_tmp_{name}", width=w, height=h, alpha=False)
    fd, tmp_path = tempfile.mkstemp(prefix=f"bg_{name}_", suffix=".jpg")
    os.close(fd)
    try:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)
        tmp.pixels.foreach_set(rgba.ravel())
        tmp.filepath_raw = tmp_path
        tmp.file_format = "JPEG"
        settings = bpy.context.scene.render.image_settings
        old_fmt, old_q = settings.file_format, settings.quality
        settings.file_format, settings.quality = "JPEG", quality
        try:
            tmp.save()
        finally:
            settings.file_format, settings.quality = old_fmt, old_q
        img = bpy.data.images.load(tmp_path, check_existing=False)
        img.name = name
        img.colorspace_settings.name = colorspace
        img.pack()
        return img
    finally:
        bpy.data.images.remove(tmp)
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


def soften_vcol(
    obj: bpy.types.Object,
    ao_floor: float = 0.72,
    ao_blend: float = 0.42,
    curv_blend: float = 0.32,
    height_floor: float = 0.42,
) -> None:
    """Keep baked COLOR_0 (R=AO, G=curvature, B=height) gentle without inked AO creases."""
    ca = obj.data.color_attributes.get("Col")
    if ca is None or not ca.data:
        return
    for datum in ca.data:
        r, g, b, a = datum.color
        datum.color = (
            max(ao_floor, 1.0 - (1.0 - r) * ao_blend),
            0.5 + (g - 0.5) * curv_blend,
            height_floor + b * (1.0 - height_floor),
            a,
        )
    obj.data.update()


def make_arm_pbr_mat(
    name: str,
    diff_img: bpy.types.Image,
    arm_img: bpy.types.Image,
    nor_img: bpy.types.Image,
    normal_strength: float = 0.85,
    *,
    ext: str = "REPEAT",
    alpha_cutoff: float | None = None,
    specular: float | None = None,
    double_sided: bool = False,
    metallic_guard: float = 1.0,
    zero_emission: bool = False,
) -> bpy.types.Material:
    """Create Principled BSDF wired with glTF ARM occlusion and neutral packed-channel guards."""
    mat = bpy.data.materials.new(name=name)
    if double_sided:
        mat.use_backface_culling = False
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Guard scalar factors at 1.0 so glTF preserves packed texture channels untouched.
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = metallic_guard
    if specular is not None and "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if zero_emission and "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = 0.0

    d_n, a_n, n_n = (nt.nodes.new("ShaderNodeTexImage") for _ in range(3))
    for node, img in ((d_n, diff_img), (a_n, arm_img), (n_n, nor_img)):
        node.image = img
        node.extension = ext
        nt.links.new(tc.outputs["UV"], node.inputs["Vector"])
    nt.links.new(d_n.outputs["Color"], bsdf.inputs["Base Color"])

    if alpha_cutoff is not None:
        cut = nt.nodes.new("ShaderNodeMath")
        cut.operation = "GREATER_THAN"
        cut.inputs[1].default_value = alpha_cutoff
        nt.links.new(d_n.outputs["Alpha"], cut.inputs[0])
        nt.links.new(cut.outputs["Value"], bsdf.inputs["Alpha"])

    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(a_n.outputs["Color"], sep.inputs["Color"])
    wire_gltf_occlusion(nt, sep.outputs["Red"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    if metallic_guard > 0.0:
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = normal_strength
    nt.links.new(n_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat
