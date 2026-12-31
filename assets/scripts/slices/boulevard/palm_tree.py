"""Modular Blender 5.3 builder for Vice Coast coconut palm tree (palm_tree.glb)."""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import mathutils
import numpy as np

SCRIPT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if SCRIPT_ROOT not in sys.path:
    sys.path.insert(0, SCRIPT_ROOT)

from lib.arm_materials import make_arm_pbr_mat
from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, bake_ao_cavity_height_vcol, clear_scene, drop_unused_images,
    export_glb, export_lod1_glb, hex_to_linear, mesh_objs, reground_z0, transfer_dome_normals, world_bounds,
)
from lib.pbr_materials import make_matte_dielectric_mat
from lib.texture_utils import (
    height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, pack_rgba_png, tileable_fbm,
)


# Geometry dimensions (Blender Z-up -> glTF Y-up).
TRUNK_HEIGHT = 6.95
TRUNK_RINGS = 22
TRUNK_SEGS = 12
COCONUT_COUNT = 4

# Crown frond tiers: (count, z_offset, length_range, width_range, start_pitch_deg, droop_deg, phase_offset)
FROND_TIERS = (
    (7, -0.20, (2.88, 3.12), (1.42, 1.58), 14.0, 102.0, 0.18),  # full lower drooping skirt
    (8, -0.02, (3.00, 3.24), (1.46, 1.62), 46.0, 80.0, 0.62),   # wide mid sweeping fountain
    (6,  0.14, (2.40, 2.70), (1.42, 1.52), 78.0, 62.0, 0.36),   # upper upright arched plume
)
FROND_SEG_LEN = 8
FROND_SEG_W = 4


def _trunk_spine(t: float) -> mathutils.Vector:
    """Gentle graceful Vice Coast S-curve trunk centerline for t in [0, 1]."""
    z = t * TRUNK_HEIGHT
    # Subtle coastal sway leaning gracefully outward with a soft counter-curve at the crown.
    x = 0.46 * math.sin(t * math.pi * 0.88) - 0.14 * math.sin(t * math.pi * 1.85)
    y = 0.18 * math.sin(t * math.pi * 0.72) + 0.05 * math.sin(t * math.pi * 1.65)
    return mathutils.Vector((x, y, z))


def _trunk_radius(t: float) -> float:
    """Flared root collar, tapered ringed shaft, and swollen crownshaft neck."""
    base_flare = 0.185 * math.exp(-t * 14.0)
    shaft = 0.245 * (1.0 - t) + 0.135 * t
    crown_swell = 0.078 * math.exp(-((t - 0.965) / 0.055) ** 2)
    # Sculpted horizontal palm-bark growth ring ridges along the shaft.
    ring_amp = 0.015 * (1.0 - 0.30 * t) * math.sin(math.pi * min(1.0, max(0.0, (t - 0.04) / 0.90)))
    ring_wave = math.sin(t * 26.0 * math.pi)
    return max(0.10, shaft + base_flare + crown_swell + ring_amp * ring_wave)


def _build_bark_material() -> bpy.types.Material:
    """Build Stylized PBR coconut palm bark from CC0 palm_tree_bark maps with hard ARM occlusion."""
    tex_folder = os.path.join(SOURCES_DIR, "textures", "palm_tree_bark")
    diff_path, arm_path, nor_path = (os.path.join(tex_folder, f"palm_tree_bark_{s}") for s in ("diffuse_1k.jpg", "arm_1k.jpg", "nor_gl_1k.png"))
    for p in (diff_path, arm_path, nor_path):
        if not os.path.exists(p):
            raise FileNotFoundError(f"Missing required CC0 palm bark texture: {p}")

    diff_np = load_image_np(diff_path, colorspace="sRGB", scale_dim=384, channels=3)
    arm_np = load_image_np(arm_path, colorspace="Non-Color", scale_dim=256, channels=3)
    nor_np = load_image_np(nor_path, colorspace="Non-Color", scale_dim=384, channels=3)

    lum = 0.2126 * diff_np[:, :, 0] + 0.7152 * diff_np[:, :, 1] + 0.0722 * diff_np[:, :, 2]
    rel = np.clip(lum / max(1e-4, float(np.mean(lum))), 0.35, 1.55)
    diff_cal = np.clip((diff_np * 0.28 + hex_rgb_srgb("#6d563f")[None, None, :] * 0.72) * np.power(rel, 1.65)[:, :, None] * 0.74, 44.0 / 255.0, 200.0 / 255.0)
    arm_out = np.stack((np.clip(0.32 + arm_np[:, :, 0] * 0.68, 0.30, 1.0), np.clip(0.80 + (arm_np[:, :, 1] - 0.55) * 0.34, 0.76, 0.95), np.zeros_like(arm_np[:, :, 0])), axis=-1)
    nor_out = nor_np.copy()
    nor_out[:, :, :2] = np.clip(0.5 + (nor_np[:, :, :2] - 0.5) * 1.12, 0.0, 1.0)

    # Always pack via stdlib PNG encoder (bypasses Blender 5.3 save_render blank/black image bug).
    diff_img = pack_rgb_png("palm_bark_diffuse", diff_cal, colorspace="sRGB", verify=True)
    arm_img = pack_rgb_png("palm_bark_arm", arm_out, colorspace="Non-Color", verify=True)
    nor_img = pack_rgb_png("palm_bark_nor_gl", nor_out, colorspace="Non-Color", verify=True)
    return make_arm_pbr_mat("palm_trunk_pbr", diff_img, arm_img, nor_img, normal_strength=1.35, metallic_guard=0.0)


def _build_planter_material() -> bpy.types.Material:
    """Single packed PBR atlas: weathered stone curb (u<0.5) + high-contrast coastal mulch/soil (u>=0.5)."""
    h, w = 192, 384
    f_c = tileable_fbm(h, w, freq_y=8, freq_x=16, octaves=3, seed=509)
    f_s = tileable_fbm(h, w, freq_y=12, freq_x=24, octaves=3, seed=733)
    f_p = tileable_fbm(h, w, freq_y=28, freq_x=56, octaves=2, seed=911)
    f_m = tileable_fbm(h, w, freq_y=40, freq_x=80, octaves=2, seed=1201)
    u_uv = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v_uv = np.linspace(1.0, 0.0, h, dtype=np.float32)[:, None]  # row 0 = v=1.0 (flip_y=False)
    is_soil = u_uv >= 0.5
    base_ao = np.clip((v_uv - 0.04) / 0.28, 0.0, 1.0)
    inner_ao = np.clip((1.0 - v_uv) / 0.12, 0.0, 1.0)
    stone_shade = (0.64 + 0.36 * base_ao) * (0.88 + 0.12 * inner_ao)
    stone_tint = np.array([1.0, 0.97, 0.92], dtype=np.float32)[None, None, :] * (1.0 - base_ao[:, :, None]) + base_ao[:, :, None]
    conc_rgb = np.clip(hex_rgb_srgb("#8f887d")[None, None, :] * stone_tint * stone_shade[:, :, None] * (0.93 + 0.16 * f_c[:, :, None]), 44.0 / 255.0, 220.0 / 255.0)
    soil_r = np.sqrt(((u_uv - 0.75) / 0.22) ** 2 + ((v_uv - 0.50) / 0.44) ** 2)
    soil_edge = np.clip(1.0 - np.clip((soil_r - 0.60) / 0.42, 0.0, 1.0) * 0.32, 0.68, 1.0)
    soil_base = hex_rgb_srgb("#4f3d2c")[None, None, :] * (0.84 + 0.44 * f_s[:, :, None])
    pebble = np.clip((f_p - 0.13) * 6.5, 0.0, 1.0)[:, :, None]
    bark = np.clip((-0.10 - f_m) * 7.0, 0.0, 1.0)[:, :, None]
    soil_mix = soil_base * (1.0 - bark * 0.52) + bark * hex_rgb_srgb("#2c231b")[None, None, :] * 0.52
    soil_rgb = np.clip((soil_mix + pebble * (hex_rgb_srgb("#c4ae8e")[None, None, :] - soil_mix) * 0.85) * soil_edge[:, :, None], 44.0 / 255.0, 212.0 / 255.0)
    diff_np = np.where(is_soil[:, :, None], soil_rgb, conc_rgb)
    conc_ao = np.clip((0.56 + 0.34 * base_ao + 0.10 * f_c) * (0.88 + 0.12 * inner_ao), 0.50, 0.98)
    soil_ao = np.clip((0.70 + 0.26 * f_s + 0.08 * pebble[:, :, 0] - 0.14 * bark[:, :, 0]) * soil_edge, 0.48, 0.98)
    ao = np.where(is_soil, soil_ao, conc_ao)
    rough = np.where(is_soil, np.clip(0.92 + 0.08 * f_s - 0.14 * pebble[:, :, 0] + 0.04 * bark[:, :, 0], 0.76, 0.98), np.clip(0.93 - 0.10 * base_ao + 0.07 * f_c, 0.76, 0.95))
    arm_np = np.stack((ao, rough, np.zeros_like(ao)), axis=-1)
    nor_np = np.where(is_soil[:, :, None], height_to_normal(0.5 + f_s * 1.1 + 0.45 * f_p - 0.30 * bark[:, :, 0], 2.1), height_to_normal(0.5 + f_c, 1.0))
    diff_i, arm_i, nor_i = pack_rgb_png("palm_planter_diffuse", diff_np, "sRGB", verify=True), pack_rgb_png("palm_planter_arm", arm_np, "Non-Color", verify=True), pack_rgb_png("palm_planter_nor_gl", nor_np, "Non-Color", verify=True)
    return make_arm_pbr_mat("palm_planter_pbr", diff_i, arm_i, nor_i, normal_strength=1.0, metallic_guard=0.0)


def _generate_frond_textures() -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image]:
    """Generate crisp serrated pinnate coconut palm frond RGBA, ARM, and OpenGL normal maps."""
    h, w = 512, 384
    ys = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]  # v=0 petiole base, v=1 tip
    xs = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]  # u=0.5 midrib
    dx = xs - 0.5
    adx = np.abs(dx)
    side = np.where(dx >= 0.0, 1.0, -1.0)

    # Central tapered rachis/midrib along entire frond.
    rachis_half_w = 0.022 * np.power(np.clip(1.0 - ys * 0.88, 0.0, 1.0), 0.72) + 0.003
    rachis_dist = adx / np.maximum(1e-4, rachis_half_w)
    rachis_mask = np.clip(1.0 - (rachis_dist - 0.82) / 0.25, 0.0, 1.0)
    rachis_mask *= (ys <= 0.985).astype(np.float32)

    # Overall lush coconut-frond silhouette width envelope.
    v_leaf = np.clip((ys - 0.09) / 0.90, 0.0, 1.0)
    envelope = 0.49 * np.sin(np.pi * np.power(v_leaf, 0.62))
    envelope = np.where(ys < 0.09, 0.0, envelope)

    # Accumulate 27 alternating curved pinnate leaflets per side.
    leaf_mask = np.zeros((h, w), dtype=np.float32)
    leaf_height = np.zeros((h, w), dtype=np.float32)
    leaf_s_map = np.zeros((h, w), dtype=np.float32)
    leaf_jit_map = np.zeros((h, w), dtype=np.float32)

    rng = np.random.default_rng(303)
    num_pairs = 27
    for side_idx, s_sign in enumerate((-1.0, 1.0)):
        side_sel = (side == s_sign)
        for i in range(num_pairs):
            frac = i / float(num_pairs - 1)
            v0 = 0.11 + frac * 0.845 + (0.011 if side_idx == 1 else 0.0)
            if v0 >= 0.975:
                continue
            env_at_v0 = float(0.49 * math.sin(math.pi * max(0.0, min(1.0, (v0 - 0.09) / 0.90)) ** 0.62))
            reach = max(0.06, env_at_v0 * float(rng.uniform(0.92, 1.04)))
            # Leaflets sweep more sharply forward near the tip of the frond.
            sweep_v = (0.088 + 0.070 * frac) * float(rng.uniform(0.92, 1.08))
            base_w = (0.0145 - 0.0040 * frac) * float(rng.uniform(0.92, 1.12))
            jitter = float(rng.uniform(-0.08, 0.08))

            s = np.clip(adx / reach, 0.0, 1.0)
            # Sweeping curved centerline for each individual leaflet.
            v_center = v0 + sweep_v * (0.68 * s + 0.32 * s * s)
            # Narrow base collar -> full blade -> crisp sharp pointed tip.
            half_w = base_w * (0.58 + 0.42 * np.sin(np.pi * np.power(s, 0.55))) * (1.0 - np.power(s, 2.2))
            half_w = np.maximum(0.0012, half_w)

            valid = side_sel & (adx >= 0.002) & (adx <= reach)
            dist_v = np.abs(ys - v_center)
            cov = np.where(valid, np.clip(1.0 - (dist_v - half_w * 0.72) / (half_w * 0.42), 0.0, 1.0), 0.0)
            # Subtle V-ridge fold down the center of each leaflet.
            ridge = np.clip(1.0 - dist_v / np.maximum(1e-4, half_w), 0.0, 1.0)
            better = cov > leaf_mask
            leaf_mask = np.where(better, cov, leaf_mask)
            leaf_height = np.where(better, ridge * (0.65 + 0.35 * (1.0 - s)), leaf_height)
            leaf_s_map = np.where(better, s, leaf_s_map)
            leaf_jit_map = np.where(better, jitter, leaf_jit_map)

    alpha = np.clip(np.maximum(rachis_mask, leaf_mask), 0.0, 1.0)
    alpha_bin = (alpha >= 0.42).astype(np.float32)

    # Rich sunlit tropical Vice Coast palm greens (#3e7036 -> #5d9646 -> #8bc44c lime tips) with warm olive rachis.
    col_base = hex_rgb_srgb("#3e7036")[None, None, :]
    col_mid = hex_rgb_srgb("#5d9646")[None, None, :]
    col_tip = hex_rgb_srgb("#8bc44c")[None, None, :]
    col_rachis_base = hex_rgb_srgb("#5c5630")[None, None, :]
    col_rachis_tip = hex_rgb_srgb("#76a43e")[None, None, :]

    fbm = tileable_fbm(h, w, freq_y=6, freq_x=6, octaves=3, seed=71)
    tip_mix = np.clip(ys * 0.55 + leaf_s_map * 0.55, 0.0, 1.0)[:, :, None]
    leaf_rgb = np.where(
        tip_mix < 0.55,
        col_base + (col_mid - col_base) * (tip_mix / 0.55),
        col_mid + (col_tip - col_mid) * ((tip_mix - 0.55) / 0.45),
    )
    # Brighten leaflet center ridge slightly and add natural tonal variation + soft vein lines.
    leaf_rgb = leaf_rgb * (0.86 + 0.16 * leaf_height[:, :, None] + leaf_jit_map[:, :, None] + fbm[:, :, None] * 0.14)
    rachis_rgb = col_rachis_base + (col_rachis_tip - col_rachis_base) * np.clip(ys, 0.0, 1.0)[:, :, None]
    rachis_blend = np.clip(rachis_mask * 1.15 - leaf_mask * 0.25, 0.0, 1.0)[:, :, None]

    # Bleed lush green into transparent background so mipmaps never produce dark fringes!
    bleed_rgb = col_base * 0.55 + col_mid * 0.45
    rgb = np.where(alpha[:, :, None] > 0.05, leaf_rgb * (1.0 - rachis_blend) + rachis_rgb * rachis_blend, bleed_rgb)
    rgb = np.clip(rgb, 38.0 / 255.0, 220.0 / 255.0)

    rgba = np.concatenate((rgb, alpha[:, :, None]), axis=-1)

    # Hard ARM map: subtle crevice AO near midrib/base, waxy sunlit leaflet roughness [0.42, 0.72].
    ao = np.clip(0.56 + 0.26 * leaf_s_map + 0.18 * ys - 0.10 * rachis_mask * (1.0 - ys), 0.56, 1.0)
    rough = np.clip(0.60 - 0.18 * leaf_height + fbm * 0.22 - 0.08 * leaf_s_map + 0.14 * rachis_mask + leaf_jit_map * 0.50, 0.42, 0.72)
    arm = np.stack((ao, rough, np.zeros_like(ao)), axis=-1)

    # Crisp leaflet V-fold + rounded rachis OpenGL normal map.
    height = np.clip(leaf_height * 0.55 + rachis_mask * 0.75 * (1.0 - np.clip(rachis_dist, 0.0, 1.0) ** 2), 0.0, 1.0)
    # Soften alpha edges on heightfield to avoid harsh normal spikes.
    height *= np.clip(alpha_bin + 0.35, 0.0, 1.0)
    nor = height_to_normal(height, strength=1.8)

    diff_img = pack_rgba_png("palm_frond_diffuse", rgba, colorspace="sRGB", flip_y=True, verify=True)
    arm_img = pack_rgb_png("palm_frond_arm", arm, colorspace="Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("palm_frond_nor_gl", nor, colorspace="Non-Color", flip_y=True, verify=True)
    return diff_img, arm_img, nor_img


def _build_frond_material() -> bpy.types.Material:
    """Build alpha-masked double-sided Stylized PBR coconut frond material with ARM occlusion."""
    diff_img, arm_img, nor_img = _generate_frond_textures()
    return make_arm_pbr_mat(
        "palm_fronds_pbr", diff_img, arm_img, nor_img,
        normal_strength=0.32, ext="CLIP", alpha_cutoff=0.42, specular=0.42, double_sided=True, metallic_guard=0.0,
    )


def _add_planter_collar(bm: bmesh.types.BMesh, uv, mat_idx: int = 2) -> None:
    """Append wider stepped-plinth octagonal stone curb (r=1.34->1.26, h=0.115) + mounded mulch/soil bed."""
    segs, angs = 8, [math.pi / 8.0 + i * (math.tau / 8.0) for i in range(8)]
    curb_prof = ((1.34, 0.0), (1.34, 0.022), (1.26, 0.044), (1.26, 0.092), (1.22, 0.115), (1.03, 0.115), (0.99, 0.072))
    crings = [[bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)) for a in angs] for r, z in curb_prof]
    vs = (0.02, 0.14, 0.28, 0.54, 0.68, 0.86, 0.96)
    for ri in range(len(crings) - 1):
        for si in range(segs):
            s1 = (si + 1) % segs
            f = bm.faces.new((crings[ri][si], crings[ri][s1], crings[ri + 1][s1], crings[ri + 1][si]))
            f.smooth, f.material_index = False, mat_idx
            u0, u1 = (0.04, 0.46) if si % 2 == 0 else (0.46, 0.04)
            f.loops[0][uv].uv, f.loops[1][uv].uv, f.loops[2][uv].uv, f.loops[3][uv].uv = (u0, vs[ri]), (u1, vs[ri]), (u1, vs[ri + 1]), (u0, vs[ri + 1])
    ctr = bm.verts.new((0.0, 0.0, 0.0))
    for si in range(segs):
        fb = bm.faces.new((ctr, crings[0][(si + 1) % segs], crings[0][si]))
        fb.smooth, fb.material_index = False, mat_idx
        for lp in fb.loops: lp[uv].uv = (0.25, 0.5)
    srings = [[bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)) for a in angs] for r, z in ((1.01, 0.068), (0.72, 0.112), (0.30, 0.132))]
    for ri in range(len(srings) - 1):
        for si in range(segs):
            s1 = (si + 1) % segs
            f = bm.faces.new((srings[ri][si], srings[ri][s1], srings[ri + 1][s1], srings[ri + 1][si]))
            f.smooth, f.material_index = True, mat_idx
            for lp in f.loops: lp[uv].uv = (0.75 + lp.vert.co.x * 0.21, 0.5 + lp.vert.co.y * 0.42)


def _build_trunk(bark_mat: bpy.types.Material, crown_mat: bpy.types.Material, planter_mat: bpy.types.Material) -> tuple[bpy.types.Object, mathutils.Vector]:
    """Build S-curved ringed palm trunk with dark-olive crownshaft collar and tucked coconut cluster."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    rings: list[list[bmesh.types.BMVert]] = []
    prev_t = mathutils.Vector((0.0, 0.0, 1.0))

    for ri in range(TRUNK_RINGS + 1):
        t = ri / float(TRUNK_RINGS)
        p = _trunk_spine(t)
        p_diff = _trunk_spine(min(1.0, t + 0.01)) - _trunk_spine(max(0.0, t - 0.01))
        tangent = p_diff.normalized() if p_diff.length > 1e-5 else prev_t
        ref = mathutils.Vector((1.0, 0.0, 0.0)) if abs(tangent.x) < 0.85 else mathutils.Vector((0.0, 1.0, 0.0))
        side_x = ref.cross(tangent).normalized()
        side_y = tangent.cross(side_x).normalized()
        r = _trunk_radius(t)
        twist = t * 0.65
        ring_verts: list[bmesh.types.BMVert] = []
        for si in range(TRUNK_SEGS + 1):
            ang = (si / float(TRUNK_SEGS)) * math.tau + twist
            rad = r * (1.0 + 0.14 * math.exp(-t * 11.0) * math.cos(ang * 5.0))
            pos = p + (side_x * math.cos(ang) + side_y * math.sin(ang)) * rad
            if ri == 0:
                pos.z = 0.0
            ring_verts.append(bm.verts.new(pos))
        rings.append(ring_verts)
        prev_t = tangent

    v_coords = [0.0]
    acc = 0.0
    for ri in range(1, TRUNK_RINGS + 1):
        acc += (_trunk_spine(ri / float(TRUNK_RINGS)) - _trunk_spine((ri - 1) / float(TRUNK_RINGS))).length
        v_coords.append(acc * 0.58)

    for ri in range(TRUNK_RINGS):
        r0, r1 = rings[ri], rings[ri + 1]
        v0, v1 = v_coords[ri], v_coords[ri + 1]
        for si in range(TRUNK_SEGS):
            u0 = (si / float(TRUNK_SEGS)) * 1.8
            u1 = ((si + 1) / float(TRUNK_SEGS)) * 1.8
            f = bm.faces.new((r0[si], r0[si + 1], r1[si + 1], r1[si]))
            f.smooth = True
            f.loops[0][uv].uv = (u0, v0)
            f.loops[1][uv].uv = (u1, v0)
            f.loops[2][uv].uv = (u1, v1)
            f.loops[3][uv].uv = (u0, v1)

    # Flush bottom cap and top crownshaft cap.
    bot_center = bm.verts.new((0.0, 0.0, 0.0))
    top_pos = _trunk_spine(1.0)
    top_center = bm.verts.new((top_pos.x, top_pos.y, top_pos.z + 0.04))
    for si in range(TRUNK_SEGS):
        fb = bm.faces.new((bot_center, rings[0][si + 1], rings[0][si]))
        fb.smooth = False
        for lp in fb.loops:
            lp[uv].uv = (lp.vert.co.x * 1.2 + 0.5, lp.vert.co.y * 1.2 + 0.5)
        ft = bm.faces.new((top_center, rings[-1][si], rings[-1][si + 1]))
        ft.smooth = True
        for lp in ft.loops:
            lp[uv].uv = (lp.vert.co.x * 1.5 + 0.5, lp.vert.co.y * 1.5 + 0.5)

    # Distinct dark-olive/brown crownshaft collar wrapping top of trunk under the frond skirt.
    crown_pos = _trunk_spine(1.0)
    col_rings: list[list[bmesh.types.BMVert]] = []
    for z_off, rad in ((-0.46, 0.202), (-0.30, 0.232), (-0.12, 0.246), (0.04, 0.212), (0.14, 0.168)):
        ring = []
        for si in range(TRUNK_SEGS):
            ang = (si / float(TRUNK_SEGS)) * math.tau
            bump = 1.0 + 0.03 * math.cos(ang * 6.0)
            ring.append(bm.verts.new((crown_pos.x + math.cos(ang) * rad * bump, crown_pos.y + math.sin(ang) * rad * bump, crown_pos.z + z_off)))
        col_rings.append(ring)
    for ri in range(len(col_rings) - 1):
        for si in range(TRUNK_SEGS):
            s1 = (si + 1) % TRUNK_SEGS
            f = bm.faces.new((col_rings[ri][si], col_rings[ri][s1], col_rings[ri + 1][s1], col_rings[ri + 1][si]))
            f.smooth, f.material_index = True, 1
            for lp in f.loops:
                lp[uv].uv = (si / float(TRUNK_SEGS), ri / 4.0)

    # Larger tucked cluster of 4 ovoid coconuts clearly visible around the crownshaft collar.
    for ci in range(COCONUT_COUNT):
        c_ang = ci * (math.tau / COCONUT_COUNT) + 0.45
        c_rad = 0.265 if ci % 2 == 0 else 0.242
        c_z = crown_pos.z - (0.37 + 0.07 * (ci % 2))
        c_center = mathutils.Vector((crown_pos.x + math.cos(c_ang) * c_rad, crown_pos.y + math.sin(c_ang) * c_rad, c_z))
        xf = mathutils.Matrix.Translation(c_center) @ mathutils.Matrix.Rotation(c_ang, 4, "Z") @ mathutils.Matrix.Rotation(0.38, 4, "Y") @ mathutils.Matrix.Diagonal((0.132, 0.122, 0.162, 1.0))
        res = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=5, radius=1.0, matrix=xf)
        for f in {f for v in res["verts"] for f in v.link_faces}:
            f.smooth, f.material_index = True, 1
            for lp in f.loops:
                d = lp.vert.co - c_center
                lp[uv].uv = (math.atan2(d.y, d.x) / math.tau + 0.5, d.z * 3.5 + 0.35)

    _add_planter_collar(bm, uv, mat_idx=2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("palm_trunk")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("palm_trunk", me)
    bpy.context.scene.collection.objects.link(obj)
    for m in (bark_mat, crown_mat, planter_mat): obj.data.materials.append(m)
    bake_ao_cavity_height_vcol(obj, samples=12, attr_name="Col", distance=0.85)
    return obj, crown_pos


def _add_frond_ribbon(
    bm: bmesh.types.BMesh, uv_layer, origin: mathutils.Vector, yaw: float, length: float,
    max_width: float, start_pitch_deg: float, droop_deg: float, roll_rad: float, sway: float,
) -> None:
    """Append one gracefully arched, V-tented pinnate palm frond blade."""
    fwd = mathutils.Vector((math.cos(yaw), math.sin(yaw), 0.0))
    side = mathutils.Vector((-math.sin(yaw), math.cos(yaw), 0.0))
    up = mathutils.Vector((0.0, 0.0, 1.0))

    # Cross-section profile across frond width: gentle inverted-V tent fold so leaflets drape cleanly.
    u_fracs = (0.0, 0.25, 0.5, 0.75, 1.0)
    z_drops = (-0.16, -0.02, 0.02, -0.02, -0.16)

    # Precompute spine points by integrating pitch angle smoothly from start_pitch downward.
    spine: list[mathutils.Vector] = [origin.copy()]
    ds = length / float(FROND_SEG_LEN)
    for si in range(1, FROND_SEG_LEN + 1):
        t = (si - 0.5) / float(FROND_SEG_LEN)
        pitch = math.radians(start_pitch_deg - droop_deg * (t ** 1.18))
        lat_curve = sway * (t ** 1.6) * ds
        step = fwd * (math.cos(pitch) * ds) + up * (math.sin(pitch) * ds) + side * lat_curve
        spine.append(spine[-1] + step)

    grid: list[list[bmesh.types.BMVert]] = []
    for si in range(FROND_SEG_LEN + 1):
        t = si / float(FROND_SEG_LEN)
        p = spine[si]
        if si == 0:
            tan = (spine[1] - spine[0]).normalized()
        elif si == FROND_SEG_LEN:
            tan = (spine[-1] - spine[-2]).normalized()
        else:
            tan = (spine[si + 1] - spine[si - 1]).normalized()
        local_up = side.cross(tan).normalized()
        local_side = tan.cross(local_up).normalized()
        # Subtle organic axial twist toward the frond tip.
        twist = roll_rad * (0.35 + 0.65 * t)
        cs, sn = math.cos(twist), math.sin(twist)
        r_side = local_side * cs + local_up * sn
        r_up = local_up * cs - local_side * sn

        # Full blade width scales gently with envelope so geometry matches the painted cutout cleanly.
        drop_scale = max_width * (0.28 + 0.72 * math.sin(math.pi * min(1.0, max(0.08, t))))
        row: list[bmesh.types.BMVert] = []
        for uf, zd in zip(u_fracs, z_drops):
            off_x = (uf - 0.5) * max_width
            off_z = zd * drop_scale
            row.append(bm.verts.new(p + r_side * off_x + r_up * off_z))
        grid.append(row)

    for si in range(FROND_SEG_LEN):
        v0 = si / float(FROND_SEG_LEN)
        v1 = (si + 1) / float(FROND_SEG_LEN)
        for wi in range(FROND_SEG_W):
            u0, u1 = u_fracs[wi], u_fracs[wi + 1]
            f = bm.faces.new((grid[si][wi], grid[si][wi + 1], grid[si + 1][wi + 1], grid[si + 1][wi]))
            f.smooth = True
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)


def _build_fronds(
    frond_mat: bpy.types.Material,
    crown_pos: mathutils.Vector,
) -> bpy.types.Object:
    """Build 21 layered arching palm fronds with AO vertex-color bake and dome normals."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()

    wind_yaw = 0.42
    for tier_idx, (count, z_off, len_rng, w_rng, pitch_deg, droop_deg, phase) in enumerate(FROND_TIERS):
        out_r = 0.15 if tier_idx == 0 else (0.09 if tier_idx == 1 else 0.04)
        for i in range(count):
            h_seed = math.sin((tier_idx + 1) * 19.7 + i * 7.3)
            h_seed2 = math.cos((tier_idx + 2) * 13.1 + i * 11.9)
            base_yaw = phase + (i / float(count)) * math.tau + h_seed * 0.22
            yaw = base_yaw - math.sin(base_yaw - wind_yaw) * (0.10 + 0.04 * tier_idx)
            wind_align = math.cos(yaw - wind_yaw)
            length = (len_rng[0] + (len_rng[1] - len_rng[0]) * (0.5 + 0.5 * h_seed)) * (0.96 + 0.07 * wind_align)
            width = w_rng[0] + (w_rng[1] - w_rng[0]) * (0.5 + 0.5 * h_seed2)
            origin = crown_pos + mathutils.Vector((math.cos(yaw) * out_r, math.sin(yaw) * out_r, z_off + h_seed * 0.045))
            _add_frond_ribbon(
                bm, uv, origin=origin, yaw=yaw, length=length, max_width=width,
                start_pitch_deg=pitch_deg + h_seed2 * 9.5 - wind_align * 5.5, droop_deg=droop_deg + h_seed * 11.0 + wind_align * 8.5,
                roll_rad=h_seed * 0.22, sway=h_seed2 * 0.28 - math.sin(yaw - wind_yaw) * 0.22,
            )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("palm_fronds")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("palm_fronds", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(frond_mat)
    # Bake AO using true surface normals first, then apply cohesive canopy dome normals.
    bake_ao_cavity_height_vcol(obj, samples=10, attr_name="Col", distance=1.4)
    transfer_dome_normals(obj, center=(crown_pos.x, crown_pos.y, crown_pos.z - 0.50), upward_bias=0.92)
    return obj


def build_palm_tree(out_dir: str) -> None:
    """Build and export Vice Coast coconut palm tree (palm_tree.glb)."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    bark_mat = _build_bark_material()
    # Dark olive-brown dielectric crownshaft collar & coconut husk material (sRGB #494f26, luma ~74).
    crown_mat = make_matte_dielectric_mat("palm_crown_pbr", hex_to_linear("#494f26"), roughness=0.62)
    planter_mat = _build_planter_material()
    frond_mat = _build_frond_material()
    _trunk_obj, crown_pos = _build_trunk(bark_mat, crown_mat, planter_mat)
    _build_fronds(frond_mat, crown_pos)

    objs = mesh_objs()
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "palm_tree.glb")
    export_glb(out_path)
    lod1_path = export_lod1_glb(out_path, ratio=0.40, min_tris=60)
    if lod1_path and os.path.exists(lod1_path):
        import json, re, struct
        b = open(lod1_path, "rb").read()
        jl = struct.unpack_from("<I", b, 12)[0]
        j = json.loads(b[20 : 20 + jl].decode("utf-8"))
        for k in ("nodes", "meshes"):
            for it in j.get(k, ()):
                if "name" in it: it["name"] = re.sub(r"\.\d{3}$", "", it["name"])
        jb = json.dumps(j, separators=(",", ":")).encode("utf-8")
        jb += b" " * ((4 - len(jb) % 4) % 4)
        rest = b[20 + jl :]
        open(lod1_path, "wb").write(struct.pack("<III", 0x46546C67, 2, 20 + len(jb) + len(rest)) + struct.pack("<II", len(jb), 0x4E4F534A) + jb + rest)
    bmin, bmax = world_bounds(objs)
    print(f"PALM_TREE BOUNDS: X=[{bmin[0]:.3f}, {bmax[0]:.3f}] Y=[{bmin[1]:.3f}, {bmax[1]:.3f}] Z=[{bmin[2]:.3f}, {bmax[2]:.3f}]")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    build_palm_tree(_parse_args().out_dir)
