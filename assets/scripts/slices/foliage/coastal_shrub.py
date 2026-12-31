"""Coastal sea-grape shrub builder (coastal_shrub.glb + _lod1.glb) from CC0 shrub_04."""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
import mathutils
import numpy as np

if __name__ == "__main__":
    _scripts_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if _scripts_dir not in sys.path:
        sys.path.insert(0, _scripts_dir)

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, soften_vcol
from lib.blender_utils import (
    REPO_ROOT,
    SOURCES_DIR,
    bake_ao_cavity_height_vcol,
    clear_scene,
    decimate_object,
    drop_unused_images,
    export_glb,
    join_and_assign,
    mesh_objs,
    reground_z0,
    transfer_dome_normals,
    tri_count,
    world_bounds,
)
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png, pack_rgba_png
from slices.foliage.foliage_common import (
    CLUMP_SPLIT_BOUNDS,
    export_foliage_lod1,
    orient_leaf_cards_outward,
    split_shrub_clumps,
)

GLTF_PATH = os.path.join(SOURCES_DIR, "shrub_04", "shrub_04_1k.gltf")
TEX_DIR = os.path.join(SOURCES_DIR, "shrub_04", "textures")
TEX_DIM = 512
MAX_LOD0_TRIS = 2650

# Dense overlapping coastal mound filling all 360 deg (clump_idx, offset_xy, yaw_deg, tilt_deg, scale_xyz, leaf_tris, stem_tris)
SHRUB_LAYOUT = (
    (3, (0.000, 0.000), 18.0, 8.0, (1.02, 1.02, 0.96), 540, 130),
    (3, (0.012, 0.012), 132.0, 10.0, (0.98, 0.98, 0.92), 540, 130),
    (1, (-0.026, 0.014), 68.0, 14.0, (1.18, 1.18, 0.88), 320, 75),
    (1, (0.026, -0.012), 192.0, 15.0, (1.16, 1.16, 0.86), 320, 75),
    (1, (-0.022, -0.020), 252.0, 14.0, (1.18, 1.18, 0.88), 320, 75),
    (1, (0.004, -0.024), 318.0, 16.0, (1.14, 1.14, 0.84), 320, 75),
)


def _build_shrub_material() -> bpy.types.Material:
    diff = load_image_np(os.path.join(TEX_DIR, "shrub_04_diff_1k.jpg"), "sRGB", TEX_DIM, 3)
    alpha = np.clip(load_image_np(os.path.join(TEX_DIR, "shrub_04_alpha_1k.png"), "Non-Color", TEX_DIM, 1)[:, :, 0], 0.0, 1.0)
    arm = load_image_np(os.path.join(TEX_DIR, "shrub_04_arm_1k.jpg"), "Non-Color", TEX_DIM, 3)
    nor_gl = load_image_np(os.path.join(TEX_DIR, "shrub_04_nor_gl_1k.jpg"), "Non-Color", TEX_DIM, 3)

    # Cleanly separate leaf texels (u < 0.77) from woody bark strip (u >= 0.77) to eliminate pale cream patches.
    u_grid = np.linspace(0.0, 1.0, TEX_DIM, dtype=np.float32)[None, :]
    is_bark = np.broadcast_to(u_grid >= 0.77, alpha.shape)
    is_leaf = ~is_bark
    tgt = hex_rgb_srgb("#3f6f32")
    warm_edge = hex_rgb_srgb("#658c38")
    bleed_green = hex_rgb_srgb("#3b662d")
    bark_dark = hex_rgb_srgb("#524030")
    bark_light = hex_rgb_srgb("#6b5540")
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    fg_leaf = (alpha > 0.35) & is_leaf
    fg_bark = (alpha > 0.35) & is_bark
    mean_luma = max(1e-4, float(np.mean(luma[fg_leaf])) if np.any(fg_leaf) else 0.40)
    rel = np.clip(luma / mean_luma, 0.50, 1.08)
    sun_mix = np.clip((rel - 0.80) * 1.8, 0.0, 1.0)[:, :, None]
    leaf_rgb = (tgt[None, None, :] * (1.0 - sun_mix * 0.42) + warm_edge[None, None, :] * (sun_mix * 0.42)) * (0.74 + 0.22 * rel[:, :, None])
    vein_det = np.clip((luma - mean_luma) * 0.80, -0.055, 0.055)[:, :, None]
    leaf_rgb = np.clip(leaf_rgb + vein_det * np.array([0.30, 0.72, 0.22], dtype=np.float32), 0.0, 1.0)
    b_luma = max(1e-4, float(np.mean(luma[fg_bark])) if np.any(fg_bark) else 0.36)
    b_t = np.clip((luma / b_luma - 0.6) / 0.8, 0.0, 1.0)[:, :, None]
    bark_rgb = bark_dark[None, None, :] * (1.0 - b_t) + bark_light[None, None, :] * b_t
    warm = np.where(is_bark[:, :, None], bark_rgb, leaf_rgb)
    # Bleed lush dark-mid green into transparent texels to prevent dark/brown mipmap fringes.
    rgb = clamp_dielectric_srgb(np.where(alpha[:, :, None] > 0.08, warm, bleed_green[None, None, :] * 0.88))

    rgba = np.concatenate((rgb, alpha[:, :, None]), axis=2)
    diff_img = pack_rgba_png("coastal_shrub_diff", rgba.astype(np.float32), "sRGB", flip_y=True, verify=True)

    ao_leaf = np.clip(0.66 + 0.22 * (rel - 0.50) / 0.58, 0.66, 0.88)
    ao_bark = np.clip(0.64 + 0.14 * b_t[:, :, 0], 0.64, 0.78)
    ao = np.where(is_bark, ao_bark, ao_leaf).astype(np.float32)
    arm_g = arm[:, :, 1]
    g_lo, g_hi = np.percentile(arm_g[fg_leaf], [5, 95]) if np.any(fg_leaf) else (0.42, 0.64)
    g_norm = np.clip((arm_g - g_lo) / max(1e-3, g_hi - g_lo), 0.0, 1.0)
    leaf_rough = np.clip(0.78 + g_norm * 0.12 + (1.0 - rel) * 0.04, 0.78, 0.92)
    bark_rough = np.clip(0.90 + g_norm * 0.05, 0.90, 0.95)
    rough = np.where(is_bark, bark_rough, leaf_rough).astype(np.float32)
    arm_img = pack_rgb_png("coastal_shrub_arm", np.stack((ao, rough, np.zeros_like(rough)), axis=2).astype(np.float32), "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("coastal_shrub_nor", clamp_nor_gl(nor_gl, min_z=0.65), "Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat("coastal_shrub_pbr", diff_img, arm_img, nor_img, normal_strength=0.60, alpha_cutoff=0.42, specular=0.22, double_sided=True, metallic_guard=0.0)


def _assemble_shrub_mound(clumps: dict[int, bpy.types.Object]) -> list[bpy.types.Object]:
    """Arrange rotated/tilted instances of decimated clumps into a cohesive lush coastal mound."""
    parts: list[bpy.types.Object] = []
    for i, (c_idx, (ox, oy), yaw_deg, tilt_deg, sc, _lb, _sb) in enumerate(SHRUB_LAYOUT):
        inst = clumps[c_idx].copy()
        inst.data = clumps[c_idx].data.copy()
        inst.name = f"_shrub_part_{i}"
        bpy.context.scene.collection.objects.link(inst)
        xf = (
            mathutils.Matrix.Translation((ox, oy, 0.0))
            @ mathutils.Matrix.Rotation(math.radians(yaw_deg), 4, "Z")
            @ mathutils.Matrix.Rotation(math.radians(tilt_deg), 4, "X")
            @ mathutils.Matrix.Diagonal((sc[0], sc[1], sc[2], 1.0))
        )
        inst.data.transform(xf)
        inst.data.update()
        parts.append(inst)
    for clump in clumps.values():
        bpy.data.objects.remove(clump, do_unlink=True)
    return parts


def _normalize_shrub_bounds(obj: bpy.types.Object) -> None:
    """Scale centered shrub mound into [1.25..1.75] x [1.25..1.75] x [0.85..1.25] (Z-up)."""
    bmin, bmax = world_bounds([obj])
    span_x, span_y, span_z = (max(1e-5, bmax[i] - bmin[i]) for i in range(3))
    cx, cy = (bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5
    sx = max(1.25 / span_x, min(1.75 / span_x, 1.54 / span_x))
    sy = max(1.25 / span_y, min(1.75 / span_y, 1.50 / span_y))
    sz = 1.04 / span_z
    obj.data.transform(mathutils.Matrix.Diagonal((sx, sy, sz, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -bmin[2])))
    obj.data.update()
    reground_z0([obj])


def build_coastal_shrub(out_dir: str) -> None:
    """Build and export Vice Coast sea-grape shrub (coastal_shrub.glb + _lod1.glb)."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    bpy.ops.import_scene.gltf(filepath=GLTF_PATH)
    imported = mesh_objs()
    if len(imported) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in imported:
            o.select_set(True)
        bpy.context.view_layer.objects.active = imported[0]
        bpy.ops.object.join()

    budgets: dict[int, tuple[int, int]] = {}
    for c_idx, _xy, _yaw, _tilt, _sc, l_b, s_b in SHRUB_LAYOUT:
        prev = budgets.get(c_idx, (0, 0))
        budgets[c_idx] = (max(prev[0], l_b), max(prev[1], s_b))
    clumps = split_shrub_clumps(mesh_objs()[0], CLUMP_SPLIT_BOUNDS, budgets, "shrub")
    shrub = join_and_assign(_assemble_shrub_mound(clumps), "shrub_foliage", _build_shrub_material(), keep_vcol=False)
    if tri_count(shrub) > MAX_LOD0_TRIS:
        decimate_object(shrub, target_tris=MAX_LOD0_TRIS, preserve_sharp=False)
    _normalize_shrub_bounds(shrub)
    flipped = orient_leaf_cards_outward(shrub, center=(0.0, 0.0, 0.40))
    bake_ao_cavity_height_vcol(shrub, samples=8, attr_name="Col", distance=0.85)
    soften_vcol(shrub, ao_floor=0.72, ao_blend=0.35)
    transfer_dome_normals(shrub, center=(0.0, 0.0, 0.40), upward_bias=0.70)

    drop_unused_images()
    out_path = os.path.join(out_dir, "coastal_shrub.glb")
    export_glb(out_path)
    export_foliage_lod1(out_path, target_tris=340, drop_bark_u_min=0.77)
    bmin, bmax = world_bounds([shrub])
    print(f"COASTAL_SHRUB BOUNDS: X=[{bmin[0]:.3f}, {bmax[0]:.3f}] Y=[{bmin[1]:.3f}, {bmax[1]:.3f}] Z=[{bmin[2]:.3f}, {bmax[2]:.3f}] TRIS={tri_count(shrub)} FLIPPED_CARDS={flipped}")


if __name__ == "__main__":
    _argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    _parser = argparse.ArgumentParser()
    _parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_coastal_shrub(_parser.parse_args(_argv).out_dir)
