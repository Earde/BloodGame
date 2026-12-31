"""Blender 5.3 builder for the Art Deco square-chamfered coastal bollard (coastal_bollard.glb).

Design: Miami Beach Ocean Drive architectural street bollard matching seawall_segment.glb:
- Stepped square-chamfered plinth (0.272 x 0.272 m base, bronze scuff trim + coral-stone steps, z = 0.00..0.14 m).
- Subtly tapered square-chamfered coral-stone column (0.200 -> 0.180 m, z = 0.14..0.78 m) with
  4 recessed vertical bronze corner reveals, 4 recessed Art Deco vertical slot panels, and
  2 horizontal mint-teal enamel speed-line accent bands.
- Flat-topped stepped pyramidal ziggurat rubbed-bronze cap (0.232 m overhanging lip -> 0.136 m flat crown, z = 0.78..0.92 m).

Exports single mesh ``bollard_body`` with 3 packed 256px hard-ARM PBR materials, <= 500 tris.
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import mathutils
import numpy as np

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.blender_utils import (
    REPO_ROOT,
    SOURCES_DIR,
    apply_bevel_and_weighted_normals,
    apply_box_uv,
    bake_ao_cavity_height_vcol,
    clear_scene,
    drop_unused_images,
    export_glb,
    reground_z0,
    tri_count,
    world_bounds,
)
from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, soften_vcol
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tileable_fbm

MAT_STONE, MAT_TEAL, MAT_BRONZE = 0, 1, 2
TARGET_HEIGHT_M, MAX_TRIS, TEX_SIZE = 0.920, 500, 256
STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")


def _build_arm_tex_mat(
    name: str, diff: np.ndarray, arm: np.ndarray, nor: np.ndarray, nor_str: float, *, flip_y: bool = False,
) -> bpy.types.Material:
    d_img = pack_rgb_png(f"{name}_diff", diff, colorspace="sRGB", flip_y=flip_y, verify=True)
    a_img = pack_rgb_png(f"{name}_arm", arm, colorspace="Non-Color", flip_y=flip_y, verify=True)
    n_img = pack_rgb_png(f"{name}_nor_gl", clamp_nor_gl(nor, min_z=0.72), colorspace="Non-Color", flip_y=flip_y, verify=True)
    return make_arm_pbr_mat(f"mat_{name}", d_img, a_img, n_img, normal_strength=nor_str, double_sided=True)


def _build_stone_mat() -> bpy.types.Material:
    """Warm coral-stone cast concrete (#cfc1aa, matte rough [0.84..0.93], metalness 0.0)."""
    sz = TEX_SIZE
    diff_p = os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg")
    arm_p = os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg")
    nor_p = os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png")
    target = hex_rgb_srgb("#cfc1aa")[None, None, :]

    if os.path.exists(diff_p) and os.path.exists(arm_p) and os.path.exists(nor_p):
        raw_d = load_image_np(diff_p, "Non-Color", sz)
        raw_a = load_image_np(arm_p, "Non-Color", sz)
        raw_n = load_image_np(nor_p, "Non-Color", sz)
        luma = 0.2126 * raw_d[:, :, 0] + 0.7152 * raw_d[:, :, 1] + 0.0722 * raw_d[:, :, 2]
        rel = np.clip((luma - float(luma.mean())) * 0.85, -0.075, 0.060)[:, :, None]
        diff = clamp_dielectric_srgb(target * 0.99 + rel * 0.65)
        ao = np.clip(0.78 + (raw_a[:, :, 0] - float(raw_a[:, :, 0].min())) * 0.24, 0.78, 1.0)
        rough = np.clip(0.885 + (raw_a[:, :, 1] - float(raw_a[:, :, 1].mean())) * 0.35, 0.84, 0.93)
        arm = np.stack((ao, rough, np.zeros_like(luma)), axis=-1).astype(np.float32)
        return _build_arm_tex_mat("bollard_stone", diff, arm, raw_n, 0.68, flip_y=True)

    s_mac = tileable_fbm(sz, sz, 6, 6, 3, 29)
    s_gr = tileable_fbm(sz, sz, 24, 24, 2, 71)
    diff = clamp_dielectric_srgb(target * (0.96 + s_mac[:, :, None] * 0.09 + s_gr[:, :, None] * 0.06))
    ao = np.clip(0.80 + (s_mac + 0.5) * 0.20, 0.78, 1.0)
    rough = np.clip(0.885 + s_mac * 0.06 + s_gr * 0.04, 0.84, 0.93)
    arm = np.stack((ao, rough, np.zeros_like(s_mac)), axis=-1).astype(np.float32)
    return _build_arm_tex_mat("bollard_stone", diff, arm, height_to_normal(s_gr * 0.6 + s_mac * 0.25, 1.6), 0.68)


def _build_materials() -> list[bpy.types.Material]:
    sz = TEX_SIZE
    mat_stone = _build_stone_mat()

    # Mint-teal enamel speed-line accent band (#3d8582, satin rough [0.34..0.44], metalness 0.08).
    t_mac = tileable_fbm(sz, sz, 6, 6, 3, 41)
    t_peel = tileable_fbm(sz, sz, 28, 28, 2, 97)
    t_mix = np.clip(0.5 + t_mac * 0.9, 0.0, 1.0)[:, :, None]
    teal_rgb = hex_rgb_srgb("#357472") * (1.0 - t_mix) + hex_rgb_srgb("#469490") * t_mix
    teal_diff = clamp_dielectric_srgb(teal_rgb * (0.98 + 0.05 * t_peel[:, :, None]))
    teal_ao = np.clip(0.84 + (t_mac + 0.5) * 0.16, 0.84, 1.0)
    teal_rough = np.clip(0.39 + t_mac * 0.07 + t_peel * 0.04, 0.34, 0.44)
    teal_metal = np.full_like(teal_rough, 0.08)
    teal_arm = np.stack((teal_ao, teal_rough, teal_metal), axis=-1).astype(np.float32)
    mat_teal = _build_arm_tex_mat(
        "bollard_teal", teal_diff, teal_arm, height_to_normal(t_peel * 0.45 + t_mac * 0.12, 0.9), 0.48
    )

    # Warm brushed satin brass-bronze (#a88456, metallic 0.78, rough [0.31..0.41]).
    b_mac = tileable_fbm(sz, sz, 6, 6, 3, 131)
    b_brush = tileable_fbm(sz, sz, 4, 32, 2, 181)
    hi = np.clip((b_mac + 0.15) * 1.35, 0.0, 1.0)[:, :, None]
    br_rgb = hex_rgb_srgb("#94744e") * (1.0 - hi) + hex_rgb_srgb("#bfa070") * hi
    br_diff = clamp_dielectric_srgb(br_rgb * (0.96 + 0.09 * b_brush[:, :, None]))
    br_ao = np.clip(0.82 + (b_mac + 0.5) * 0.18, 0.82, 1.0)
    br_rough = np.clip(0.36 - 0.04 * hi[:, :, 0] + b_brush * 0.05, 0.31, 0.41)
    br_metal = np.full_like(br_rough, 0.78)
    br_arm = np.stack((br_ao, br_rough, br_metal), axis=-1).astype(np.float32)
    mat_bronze = _build_arm_tex_mat(
        "bollard_bronze", br_diff, br_arm, height_to_normal(b_brush * 0.65 + b_mac * 0.20, 1.3), 0.52
    )
    return [mat_stone, mat_teal, mat_bronze]


def _chamfer_sq_pts(hw: float, ch: float) -> list[tuple[float, float]]:
    """8 CCW points of an axis-aligned chamfered square (flat faces at +/-X, +/-Y)."""
    c = max(0.002, min(ch, hw * 0.45))
    return [
        (hw, -hw + c),
        (hw, hw - c),
        (hw - c, hw),
        (-hw + c, hw),
        (-hw, hw - c),
        (-hw, -hw + c),
        (-hw + c, -hw),
        (hw - c, -hw),
    ]


def _add_chamfer_loft(
    bm: bmesh.types.BMesh,
    tiers: list[tuple[float, float, float]],
    band_mats: list[int],
    *,
    cap_bottom: bool = False,
    cap_top: bool = False,
    bottom_mat: int | None = None,
    top_mat: int | None = None,
) -> None:
    """Loft a series of ``(z, half_width, chamfer)`` chamfered-square rings with crisp flat faces."""
    rings = [[bm.verts.new((x, y, z)) for x, y in _chamfer_sq_pts(hw, ch)] for z, hw, ch in tiers]
    n = 8
    for i in range(len(rings) - 1):
        m = band_mats[i]
        r0, r1 = rings[i], rings[i + 1]
        for s in range(n):
            sn = (s + 1) % n
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = m
            f.smooth = False
    if cap_bottom:
        f = bm.faces.new(list(reversed(rings[0])))
        f.material_index = bottom_mat if bottom_mat is not None else band_mats[0]
        f.smooth = False
    if cap_top:
        f = bm.faces.new(rings[-1])
        f.material_index = top_mat if top_mat is not None else band_mats[-1]
        f.smooth = False


def _column_ring_pts(hw: float, ch: float, slot_hw: float, corner_inset: float) -> list[tuple[float, float]]:
    """24 CCW points around a chamfered square: 4 flat faces split for slots + 4 recessed corner reveals.

    Per quadrant ``q`` (starting from ``+X`` face going CCW):
      [0] face end_l / corner outer_a -> [1] slot_l -> [2] slot_r -> [3] face end_r ->
      [4] corner in_a -> [5] corner in_b
    """
    d = corner_inset / math.sqrt(2.0)
    # Four axis-aligned unit frame bases (face outward normal u, tangent v CCW).
    bases = ((1.0, 0.0, 0.0, 1.0), (0.0, 1.0, -1.0, 0.0), (-1.0, 0.0, 0.0, -1.0), (0.0, -1.0, 1.0, 0.0))
    pts: list[tuple[float, float]] = []
    for ux, uy, vx, vy in bases:
        c_end = hw - ch
        sh = min(slot_hw, c_end - 0.012)
        # Flat face left edge -> slot_l -> slot_r -> flat face right edge
        for t in (-c_end, -sh, sh, c_end):
            pts.append((ux * hw + vx * t, uy * hw + vy * t))
        # Recessed diagonal corner reveal endpoints (inset perpendicular to the 45° chamfer).
        in_a = (hw - d, hw - ch - d)
        in_b = (hw - ch - d, hw - d)
        # Rotate (in_a, in_b) into current quadrant using basis: +X -> u, +Y -> v.
        pts.append((ux * in_a[0] + vx * in_a[1], uy * in_a[0] + vy * in_a[1]))
        pts.append((ux * in_b[0] + vx * in_b[1], uy * in_b[0] + vy * in_b[1]))
    return pts


def _add_deco_column(bm: bmesh.types.BMesh) -> None:
    """Watertight tapered square-chamfered column (z=0.14..0.78 m) w/ 4 bronze corner reveals & 4 recessed slots."""
    z_levels = (0.140, 0.206, 0.584, 0.780)
    taper = lambda z: (
        0.100 + (0.090 - 0.100) * ((z - 0.140) / (0.780 - 0.140)),
        0.020 + (0.018 - 0.020) * ((z - 0.140) / (0.780 - 0.140)),
        0.032 + (0.029 - 0.032) * ((z - 0.140) / (0.780 - 0.140)),
    )
    corner_inset = 0.0045
    slot_depth = 0.0125
    rings = [
        [bm.verts.new((x, y, z)) for x, y in _column_ring_pts(*taper(z), corner_inset)]
        for z in z_levels
    ]
    n = 24
    # In each 6-vertex quadrant:
    #   s % 6 in (0, 1, 2): flat stone face (1 = recessed slot zone on band 1)
    #   s % 6 in (3, 4, 5): recessed corner reveal (MAT_BRONZE)
    bases = ((1.0, 0.0, 0.0, 1.0), (0.0, 1.0, -1.0, 0.0), (-1.0, 0.0, 0.0, -1.0), (0.0, -1.0, 1.0, 0.0))

    for bi in range(len(rings) - 1):
        r0, r1 = rings[bi], rings[bi + 1]
        for s in range(n):
            sn = (s + 1) % n
            local = s % 6
            q = s // 6
            if bi == 1 and local == 1:
                # Carve real recessed vertical Art Deco slot pocket on all 4 flat faces.
                ux, uy, _, _ = bases[q]
                # Narrow slightly inside pocket for crisp catch-light side bevels.
                b_l, b_r, t_r, t_l = r0[s], r0[sn], r1[sn], r1[s]
                in_off = mathutils.Vector((-ux * slot_depth, -uy * slot_depth, 0.0))
                p_bl = bm.verts.new(b_l.co + in_off)
                p_br = bm.verts.new(b_r.co + in_off)
                p_tr = bm.verts.new(t_r.co + in_off)
                p_tl = bm.verts.new(t_l.co + in_off)
                # Side bevel walls in coral stone for crisp architectural shadow frame.
                for wall in ((b_l, p_bl, p_tl, t_l), (p_br, b_r, t_r, p_tr), (b_l, b_r, p_br, p_bl), (p_tl, p_tr, t_r, t_l)):
                    fw = bm.faces.new(wall)
                    fw.material_index = MAT_STONE
                    fw.smooth = False
                # Back recessed strip in rubbed bronze for crisp Art Deco contrast.
                fb = bm.faces.new((p_bl, p_br, p_tr, p_tl))
                fb.material_index = MAT_BRONZE
                fb.smooth = False
            else:
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.material_index = MAT_BRONZE if local >= 3 else MAT_STONE
                f.smooth = False


def _build_bollard_mesh(mats: list[bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()

    # 1. Stepped square-chamfered architectural plinth (0.272 x 0.272 m base -> 0.198 m column seat, z = 0.00..0.14 m).
    _add_chamfer_loft(
        bm,
        tiers=[
            (0.000, 0.136, 0.026),  # Base bronze scuff trim (0.272 x 0.272 m)
            (0.036, 0.136, 0.026),
            (0.036, 0.124, 0.023),  # Flat ledge -> coral-stone lower plinth
            (0.098, 0.124, 0.023),  # Coral-stone lower plinth
            (0.124, 0.111, 0.020),  # Crisp chamfered step to bronze collar overhang
            (0.140, 0.111, 0.020),  # Bronze collar trim
            (0.140, 0.099, 0.019),  # Flush seat tucked beneath column base
        ],
        band_mats=[MAT_BRONZE, MAT_BRONZE, MAT_STONE, MAT_STONE, MAT_BRONZE, MAT_BRONZE],
        cap_bottom=True,
        bottom_mat=MAT_BRONZE,
    )

    # 2. Tapered square-chamfered coral-stone column (z = 0.14..0.78 m) w/ recessed bronze corners & 4 slot panels.
    _add_deco_column(bm)

    # 3. Two horizontal mint-teal enamel speed-line accent bands wrapping continuously around the upper shaft.
    for z0, z1, hw_outer, ch_outer in (
        (0.628, 0.666, 0.0980, 0.0185),
        (0.698, 0.736, 0.0968, 0.0182),
    ):
        hw_in = hw_outer - 0.0130
        ch_in = ch_outer - 0.0020
        _add_chamfer_loft(
            bm,
            tiers=[
                (z0, hw_in, ch_in),
                (z0 + 0.004, hw_outer, ch_outer),
                (z1 - 0.004, hw_outer, ch_outer),
                (z1, hw_in, ch_in),
            ],
            band_mats=[MAT_TEAL, MAT_TEAL, MAT_TEAL],
        )

    # 4. Flat-topped stepped pyramidal ziggurat rubbed-bronze cap (z = 0.78..0.92 m, overhanging 0.232 m lip).
    _add_chamfer_loft(
        bm,
        tiers=[
            (0.780, 0.088, 0.017),  # Soffit tucked cleanly into stone column top (0.090)
            (0.780, 0.116, 0.022),  # Bold overhanging cap lip (0.232 x 0.232 m)
            (0.824, 0.116, 0.022),
            (0.824, 0.092, 0.018),  # Flat step ledge -> Tier 2 riser (0.184 x 0.184 m)
            (0.868, 0.092, 0.018),
            (0.868, 0.068, 0.014),  # Flat step ledge -> Tier 3 crown (0.136 x 0.136 m)
            (0.916, 0.068, 0.014),
            (0.920, 0.063, 0.013),  # Subtle crisp top bevel to flat crown at 0.920 m
        ],
        band_mats=[MAT_BRONZE, MAT_BRONZE, MAT_BRONZE, MAT_BRONZE, MAT_BRONZE, MAT_BRONZE, MAT_BRONZE],
        cap_top=True,
        top_mat=MAT_BRONZE,
    )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # 1.0 UV scale -> exact 256 px/m texel density across all flat faces with zero stretching.
    apply_box_uv(bm, scale=1.0, layer_name="UVMap")
    me = bpy.data.meshes.new("bollard_body")
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new("bollard_body", me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=85)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=0.72, ao_blend=0.42, curv_blend=0.30, height_floor=0.42)
    return obj


def build_coastal_bollard(out_dir: str) -> None:
    """Build and export ``coastal_bollard.glb`` into ``out_dir``."""
    clear_scene()
    body = _build_bollard_mesh(_build_materials())
    reground_z0([body])
    bmin, bmax = world_bounds([body])
    cur_h = bmax[2] - bmin[2]
    if abs(cur_h - TARGET_HEIGHT_M) > 0.005 and cur_h > 1e-4:
        body.data.transform(mathutils.Matrix.Scale(TARGET_HEIGHT_M / cur_h, 4))
        body.data.update()
        reground_z0([body])
        bmin, bmax = world_bounds([body])
    tris = tri_count(body)
    assert tris <= MAX_TRIS, f"coastal_bollard tris={tris} exceeds cap {MAX_TRIS}"
    drop_unused_images()
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "coastal_bollard.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    print(
        f"COASTAL_BOLLARD | {os.path.getsize(out_path):,} bytes | {tris} tris | "
        f"mats={len(body.data.materials)} | "
        f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | "
        f"minZ={bmin[2]:.4f}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build coastal_bollard.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    build_coastal_bollard(os.path.abspath(_parse_args().out_dir))
