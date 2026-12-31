"""Coastal flowering hibiscus hedgerow builder (coastal_hedgerow.glb + _lod1.glb).

Composes 3 overlapping, asymmetric, varied-height multi-branch CC0 ``shrub_04`` sub-shrubs
along X with 26 vertex-anchored 3D cupped coral-crimson hibiscus blossoms.
"""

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
from slices.foliage.hibiscus_bloom import (
    BLOOM_PETAL_SEGS,
    attach_hibiscus_blooms,
    paint_hibiscus_bloom,
    sample_outer_leaf_anchors,
)

GLTF_PATH = os.path.join(SOURCES_DIR, "shrub_04", "shrub_04_1k.gltf")
TEX_DIR = os.path.join(SOURCES_DIR, "shrub_04", "textures")

TEX_DIM = 512
MAX_LOD0_TRIS = 3450
BLOOM_COUNT = 26

# 3 overlapping, asymmetric sub-shrub clusters along X in source units (later normalized to meters).
# Each cluster pairs a full multi-branch hero clump (3) with tilted ground-hugging low-mid skirts (1)
# including front/rear saddle bridges so zero bare-trunk arch gaps appear from any angle.
SUB_SHRUB_GROUPS = (
    (0, (-0.052, -0.004), (
        (2, (0.000, 0.000), 25.0, 5.0, (1.24, 1.22, 0.98), 380, 48),
        (1, (-0.012, 0.010), 145.0, 7.0, (1.26, 1.22, 0.92), 300, 34),
        (1, (0.018, -0.014), 68.0, 7.0, (1.26, 1.22, 0.88), 300, 34),
    )),
    (1, (0.000, 0.006), (
        (3, (0.000, 0.000), 12.0, 5.0, (1.14, 1.12, 1.02), 490, 58),
        (1, (0.004, 0.016), 308.0, 7.0, (1.28, 1.22, 0.88), 300, 34),
        (1, (-0.004, -0.016), 128.0, 7.0, (1.26, 1.20, 0.86), 300, 34),
    )),
    (2, (0.052, -0.004), (
        (2, (0.000, 0.000), 210.0, 5.0, (1.22, 1.20, 0.96), 380, 48),
        (1, (-0.018, -0.012), 198.0, 7.0, (1.26, 1.22, 0.88), 300, 34),
        (1, (0.012, 0.012), 36.0, 7.0, (1.24, 1.20, 0.90), 300, 34),
    )),
)


def _build_hedge_material() -> bpy.types.Material:
    diff = load_image_np(os.path.join(TEX_DIR, "shrub_04_diff_1k.jpg"), "sRGB", TEX_DIM, 3)
    alpha = np.clip(load_image_np(os.path.join(TEX_DIR, "shrub_04_alpha_1k.png"), "Non-Color", TEX_DIM, 1)[:, :, 0], 0.0, 1.0).copy()
    arm = load_image_np(os.path.join(TEX_DIR, "shrub_04_arm_1k.jpg"), "Non-Color", TEX_DIM, 3)
    nor_gl = load_image_np(os.path.join(TEX_DIR, "shrub_04_nor_gl_1k.jpg"), "Non-Color", TEX_DIM, 3).copy()

    # Unify leaves into lush coastal emerald-olive (#32682f core -> #569244 sunlit tips) and keep
    # the woody stem strip (u >= 0.77 in shrub_04_1k atlas) warm rough hibiscus bark (#4d3b2c).
    u_grid = np.linspace(0.0, 1.0, TEX_DIM, dtype=np.float32)[None, :]
    is_bark = np.broadcast_to(u_grid >= 0.77, alpha.shape)
    is_leaf = ~is_bark
    core_green = hex_rgb_srgb("#32682f")
    tip_green = hex_rgb_srgb("#569244")
    bleed_green = hex_rgb_srgb("#356630")
    bark_dark = hex_rgb_srgb("#4a3a2c")
    bark_light = hex_rgb_srgb("#634d3a")
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    fg_leaf = (alpha > 0.35) & is_leaf
    fg_bark = (alpha > 0.35) & is_bark
    mean_luma = max(1e-4, float(np.mean(luma[fg_leaf])) if np.any(fg_leaf) else 0.40)
    rel = np.clip(luma / mean_luma, 0.56, 1.10)
    sun_mix = np.clip((rel - 0.82) * 1.8, 0.0, 1.0)[:, :, None]
    leaf_rgb = (core_green[None, None, :] * (1.0 - sun_mix * 0.46) + tip_green[None, None, :] * (sun_mix * 0.46)) * (0.74 + 0.22 * rel[:, :, None])
    # Preserve natural vein micro-contrast from source luminance without dry brown/yellow patches.
    vein_det = np.clip((luma - mean_luma) * 0.85, -0.06, 0.06)[:, :, None]
    leaf_rgb = np.clip(leaf_rgb + vein_det * np.array([0.25, 0.75, 0.20], dtype=np.float32), 0.0, 1.0)
    leaf_rgb *= np.array([0.88, 1.04, 0.88], dtype=np.float32)
    b_luma = max(1e-4, float(np.mean(luma[fg_bark])) if np.any(fg_bark) else 0.36)
    b_t = np.clip((luma / b_luma - 0.6) / 0.8, 0.0, 1.0)[:, :, None]
    bark_rgb = bark_dark[None, None, :] * (1.0 - b_t) + bark_light[None, None, :] * b_t
    rich = np.where(is_bark[:, :, None], bark_rgb, leaf_rgb)
    r_luma = (0.2126 * rich[:, :, 0] + 0.7152 * rich[:, :, 1] + 0.0722 * rich[:, :, 2])[:, :, None]
    rich = np.where(is_bark[:, :, None], rich, np.clip(r_luma + (rich - r_luma) * 1.30, 0.0, 1.0))

    # Bleed matching color into transparent texels to eliminate dark/brown mipmap fringes.
    bg_col = np.where(is_bark[:, :, None], bark_dark[None, None, :], bleed_green[None, None, :] * 0.90)
    rgb = np.where(alpha[:, :, None] > 0.08, rich, bg_col).copy()

    # Replace shrub_04's broken AO map (0.004 vs 0.976 jump!) with balanced foliage AO; real 3D AO lives in COLOR_0.
    ao_leaf = np.clip(0.66 + 0.22 * (rel - 0.56) / 0.54, 0.66, 0.88)
    ao_bark = np.clip(0.64 + 0.14 * b_t[:, :, 0], 0.64, 0.78)
    ao = np.where(is_bark, ao_bark, ao_leaf).astype(np.float32).copy()

    # Glare-free 3-band dielectric roughness separation:
    # satin-waxy leaves [0.58..0.70], soft-matte blooms [0.76..0.82], rough woody stems [0.90..0.95].
    arm_g = arm[:, :, 1]
    g_lo, g_hi = np.percentile(arm_g[fg_leaf], [5, 95]) if np.any(fg_leaf) else (0.42, 0.64)
    g_norm = np.clip((arm_g - g_lo) / max(1e-3, g_hi - g_lo), 0.0, 1.0)
    leaf_rough = np.clip(0.58 + g_norm * 0.10 + (1.0 - rel) * 0.04, 0.58, 0.70)
    bark_rough = np.clip(0.90 + g_norm * 0.05, 0.90, 0.95)
    rough = np.where(is_bark, bark_rough, leaf_rough).astype(np.float32).copy()

    paint_hibiscus_bloom(rgb, alpha, ao, rough, nor_gl, TEX_DIM)
    rgb = clamp_dielectric_srgb(rgb)

    rgba = np.concatenate((rgb, np.clip(alpha, 0.0, 1.0)[:, :, None]), axis=2).astype(np.float32)
    arm_out = np.stack((ao, rough, np.zeros_like(rough)), axis=2).astype(np.float32)
    nor_out = clamp_nor_gl(nor_gl, min_z=0.65)

    diff_img = pack_rgba_png("coastal_hedge_diff", rgba, "sRGB", flip_y=True, verify=True)
    arm_img = pack_rgb_png("coastal_hedge_arm", arm_out, "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("coastal_hedge_nor", nor_out, "Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat(
        "coastal_hedge_pbr", diff_img, arm_img, nor_img,
        normal_strength=0.60, alpha_cutoff=0.42, double_sided=True, metallic_guard=0.0,
    )


def _assemble_sub_shrubs(
    clumps: dict[int, bpy.types.Object],
) -> tuple[list[bpy.types.Object], list[mathutils.Vector], int]:
    """Assemble 3 distinct overlapping multi-branch sub-shrubs with outward-oriented leaf cards."""
    sub_objs: list[bpy.types.Object] = []
    group_centers: list[mathutils.Vector] = []
    total_flipped = 0

    for gid, (gx, gy), parts in SUB_SHRUB_GROUPS:
        piece_objs: list[bpy.types.Object] = []
        for pi, (c_idx, (dx, dy), yaw_deg, tilt_deg, sc, _lb, _sb) in enumerate(parts):
            inst = clumps[c_idx].copy()
            inst.data = clumps[c_idx].data.copy()
            inst.name = f"_hedge_g{gid}_p{pi}"
            bpy.context.scene.collection.objects.link(inst)
            xf = (
                mathutils.Matrix.Translation((dx, dy, 0.0))
                @ mathutils.Matrix.Rotation(math.radians(yaw_deg), 4, "Z")
                @ mathutils.Matrix.Rotation(math.radians(tilt_deg), 4, "X")
                @ mathutils.Matrix.Diagonal((sc[0], sc[1], sc[2], 1.0))
            )
            inst.data.transform(xf)
            inst.data.update()
            piece_objs.append(inst)
        bpy.ops.object.select_all(action="DESELECT")
        for p in piece_objs:
            p.select_set(True)
        bpy.context.view_layer.objects.active = piece_objs[0]
        if len(piece_objs) > 1:
            bpy.ops.object.join()
        grp = bpy.context.view_layer.objects.active
        grp.name = f"_hedge_sub_{gid}"
        bmin, bmax = world_bounds([grp])
        local_ctr = (0.0, 0.0, (bmin[2] + bmax[2]) * 0.42)
        total_flipped += orient_leaf_cards_outward(grp, center=local_ctr, upward_bias=0.05)
        grp.data.transform(mathutils.Matrix.Translation((gx, gy, -bmin[2])))
        grp.data.update()
        sub_objs.append(grp)
        group_centers.append(mathutils.Vector((gx, gy, local_ctr[2] - bmin[2])))

    for clump in clumps.values():
        bpy.data.objects.remove(clump, do_unlink=True)
    return sub_objs, group_centers, total_flipped


def _normalize_hedge_bounds(
    obj: bpy.types.Object,
    group_centers: list[mathutils.Vector],
) -> list[mathutils.Vector]:
    """Scale into widthX=[2.0, 2.65], lengthZ(Y)=[1.15, 1.55], heightY(Z)=[0.92, 1.32], minZ=0."""
    bmin, bmax = world_bounds([obj])
    span_x, span_y, span_z = (max(1e-5, bmax[i] - bmin[i]) for i in range(3))
    cx, cy = (bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5
    sx = max(2.05 / span_x, min(2.60 / span_x, 2.28 / span_x))
    sy = max(1.18 / span_y, min(1.52 / span_y, 1.38 / span_y))
    sz = max(0.95 / span_z, min(1.28 / span_z, 1.12 / span_z))
    xf = mathutils.Matrix.Diagonal((sx, sy, sz, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -bmin[2]))
    obj.data.transform(xf)
    # Gently seat lower bare trunk tips into soil plane so foliage skirts hug z=0 with zero stilts.
    for v in obj.data.vertices:
        v.co.z = max(0.0, v.co.z - 0.055)
    obj.data.update()
    reground_z0([obj])
    return [xf @ c - mathutils.Vector((0.0, 0.0, 0.055)) for c in group_centers]


def build_coastal_hedgerow(out_dir: str) -> None:
    """Build and export coastal_hedgerow.glb and coastal_hedgerow_lod1.glb."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    if not os.path.exists(GLTF_PATH):
        raise FileNotFoundError(f"Missing CC0 source: {GLTF_PATH}")
    bpy.ops.import_scene.gltf(filepath=GLTF_PATH)
    imported = mesh_objs()
    if len(imported) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in imported:
            o.select_set(True)
        bpy.context.view_layer.objects.active = imported[0]
        bpy.ops.object.join()

    budgets: dict[int, tuple[int, int]] = {}
    for _gid, _xy, parts in SUB_SHRUB_GROUPS:
        for c_idx, _dxy, _yaw, _tilt, _sc, l_b, s_b in parts:
            prev = budgets.get(c_idx, (0, 0))
            budgets[c_idx] = (max(prev[0], l_b), max(prev[1], s_b))
    clumps = split_shrub_clumps(mesh_objs()[0], CLUMP_SPLIT_BOUNDS, budgets, "hedge")
    sub_objs, raw_centers, flipped = _assemble_sub_shrubs(clumps)
    hedge = join_and_assign(sub_objs, "hedge_foliage", _build_hedge_material(), keep_vcol=False)
    group_centers = _normalize_hedge_bounds(hedge, raw_centers)

    max_foliage_tris = MAX_LOD0_TRIS - BLOOM_COUNT * BLOOM_PETAL_SEGS
    if tri_count(hedge) > max_foliage_tris:
        decimate_object(hedge, target_tris=max_foliage_tris, preserve_sharp=False)

    anchors = sample_outer_leaf_anchors(hedge, group_centers, BLOOM_COUNT)
    bloom_count = attach_hibiscus_blooms(hedge, anchors)
    reground_z0([hedge])

    tris = tri_count(hedge)
    assert tris <= MAX_LOD0_TRIS, f"coastal_hedgerow tris={tris} exceeds cap {MAX_LOD0_TRIS}"

    bake_ao_cavity_height_vcol(hedge, samples=8, attr_name="Col", distance=0.90)
    soften_vcol(hedge, ao_floor=0.58, ao_blend=0.52)
    transfer_dome_normals(hedge, center=(0.0, 0.0, 0.44), upward_bias=0.14)

    drop_unused_images()
    out_path = os.path.join(out_dir, "coastal_hedgerow.glb")
    export_glb(out_path)
    export_foliage_lod1(out_path, target_tris=360, drop_bark_u_min=0.77)
    bmin, bmax = world_bounds([hedge])
    print(
        f"COASTAL_HEDGEROW BOUNDS: X=[{bmin[0]:.3f}, {bmax[0]:.3f}] "
        f"Y=[{bmin[1]:.3f}, {bmax[1]:.3f}] Z=[{bmin[2]:.3f}, {bmax[2]:.3f}] "
        f"DIMS=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) "
        f"TRIS={tris} BLOOMS={bloom_count} FLIPPED_CARDS={flipped}"
    )


if __name__ == "__main__":
    _argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    _parser = argparse.ArgumentParser(description="Build coastal_hedgerow.glb")
    _parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_coastal_hedgerow(_parser.parse_args(_argv).out_dir)
