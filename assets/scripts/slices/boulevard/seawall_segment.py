"""Blender 5.3 builder for the modular 8.0 m Vice Coast seawall balustrade (seawall_segment.glb).

Footprint (Blender Z-up -> glTF Y-up):
- ``X`` in ``[-4.00, +4.00]`` (``widthX = 8.00 m`` exact, half-piers flush-abut when tiled every 8 m).
- ``Y`` in ``[-0.31, +0.31]`` (``lengthZ = 0.62 m`` at stepped pier caps).
- ``Z`` in ``[0.00, 1.24]`` (``minY = 0.00 m``, coping rail top at ``1.14 m``, pier caps at ``1.24 m``).

Exports exactly 2 meshes (``seawall_body``, ``seawall_trim``) with 3 materials
(``mat_seawall_coral``, ``mat_seawall_stucco``, ``mat_seawall_teal``) and ``<= 1,200`` tris.
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.blender_utils import (
    REPO_ROOT,
    SOURCES_DIR,
    apply_box_uv,
    bake_ao_cavity_height_vcol,
    clear_scene,
    drop_unused_images,
    export_glb,
    hex_to_linear,
    reground_z0,
    tri_count,
    world_bounds,
)
from lib.arm_materials import clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.pbr_materials import make_matte_dielectric_mat
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png

HALF_LEN = 4.00  # 8.00 m modular width along X
END_PIER_IN = 3.68  # End half-piers span [-4.00, -3.68] and [+3.68, +4.00] (joined = 0.64 m)
CTR_PIER_HX = 0.32  # Center pier spans [-0.32, +0.32] (0.64 m, matches joined end piers)
BALUSTERS_PER_BAY = 5  # 10 hexagonal balusters total, 0.56 m center-to-center

CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")
STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")


def _build_coral_material() -> bpy.types.Material:
    diff = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 512)
    arm = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_arm_1k.jpg"), "Non-Color", 512)
    nor = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)

    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    # Lift dark lichen troughs & narrow contrast so coral stone reads sun-baked and stylized.
    luma_mean = float(luma.mean())
    rel = np.clip((luma - luma_mean) * 0.28, -0.045, 0.040)[:, :, None]
    # Warm Vice Coast weathered coral limestone (#ccc2ae) matching Art Bible coastal palette.
    target = hex_rgb_srgb("#ccc2ae")[None, None, :]
    neutral = 0.30 * diff + 0.70 * np.repeat(luma[:, :, None], 3, axis=2)
    base_tint = neutral * (target / np.maximum(neutral.mean(axis=(0, 1), keepdims=True), 1e-4))
    tinted = np.clip(0.72 * (target + rel) + 0.28 * base_tint, 0.24, 0.87)

    # Gentle AO floor (>= 0.74) eliminates mossy blotches and dark cel-outline creases.
    ao = np.clip(0.74 + (arm[:, :, 0] - float(arm[:, :, 0].min())) * 0.28, 0.74, 1.0)
    rough = np.clip(0.86 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 0.40, 0.79, 0.93)
    arm_out = np.stack((ao, rough, np.zeros_like(luma)), axis=-1)

    return make_arm_pbr_mat(
        "mat_seawall_coral",
        pack_jpeg_image("seawall_coral_diff", tinted, "sRGB", quality=86),
        pack_jpeg_image("seawall_coral_arm", arm_out, "Non-Color", quality=86),
        pack_rgb_png("seawall_coral_nor_gl", clamp_nor_gl(nor, 0.62), "Non-Color", flip_y=True, verify=True),
        normal_strength=0.72,
    )


def _build_stucco_material() -> bpy.types.Material:
    diff = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 512)
    arm = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 512)
    nor = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)

    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    rel = np.clip((luma - float(luma.mean())) * 0.95, -0.09, 0.07)[:, :, None]
    # Art Deco cream stucco (#e1d4be) clamped safely inside dielectric [38, 230] sRGB.
    tinted = np.clip(hex_rgb_srgb("#e1d4be")[None, None, :] * 0.98 + rel * 0.65, 0.24, 0.89)

    ao = np.clip(0.76 + (arm[:, :, 0] - float(arm[:, :, 0].min())) * 0.26, 0.76, 1.0)
    rough = np.clip(0.83 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 0.42, 0.76, 0.91)
    arm_out = np.stack((ao, rough, np.zeros_like(luma)), axis=-1)

    return make_arm_pbr_mat(
        "mat_seawall_stucco",
        pack_jpeg_image("seawall_stucco_diff", tinted, "sRGB", quality=86),
        pack_jpeg_image("seawall_stucco_arm", arm_out, "Non-Color", quality=86),
        pack_rgb_png("seawall_stucco_nor_gl", clamp_nor_gl(nor, 0.64), "Non-Color", flip_y=True, verify=True),
        normal_strength=0.64,
    )


def _extrude_x_profile(
    bm: bmesh.types.BMesh,
    x0: float,
    x1: float,
    profile_yz: list[tuple[float, float]],
    mat_idx: int = 0,
    cap_x0: bool = True,
    cap_x1: bool = True,
    smooth: bool = False,
    closed_profile: bool = True,
) -> list[bmesh.types.BMFace]:
    """Extrude a CCW ``(y, z)`` polygon profile along ``X`` from ``x0`` to ``x1``."""
    v0 = [bm.verts.new((x0, y, z)) for y, z in profile_yz]
    v1 = [bm.verts.new((x1, y, z)) for y, z in profile_yz]
    n = len(profile_yz)
    seg_count = n if closed_profile else n - 1
    faces: list[bmesh.types.BMFace] = []
    for i in range(seg_count):
        j = (i + 1) % n
        f = bm.faces.new((v0[i], v1[i], v1[j], v0[j]))
        f.material_index = mat_idx
        f.smooth = smooth
        faces.append(f)
    if cap_x0:
        f0 = bm.faces.new(list(reversed(v0)))
        f0.material_index = mat_idx
        f0.smooth = False
        faces.append(f0)
    if cap_x1:
        f1 = bm.faces.new(v1)
        f1.material_index = mat_idx
        f1.smooth = False
        faces.append(f1)
    return faces


def _add_box_tier(
    bm: bmesh.types.BMesh,
    x0: float,
    x1: float,
    hy0: float,
    z0: float,
    hy1: float,
    z1: float,
    mat_idx: int = 0,
    cap_bot: bool = False,
    cap_top: bool = False,
    skip_x0: bool = False,
    skip_x1: bool = False,
) -> None:
    """Create a crisp 4-sided tapered or straight stepped Art Deco pier tier."""
    vb = [
        bm.verts.new((x0, -hy0, z0)),
        bm.verts.new((x1, -hy0, z0)),
        bm.verts.new((x1, hy0, z0)),
        bm.verts.new((x0, hy0, z0)),
    ]
    vt = [
        bm.verts.new((x0, -hy1, z1)),
        bm.verts.new((x1, -hy1, z1)),
        bm.verts.new((x1, hy1, z1)),
        bm.verts.new((x0, hy1, z1)),
    ]
    for i in range(4):
        if (i == 1 and skip_x1) or (i == 3 and skip_x0):
            continue
        j = (i + 1) % 4
        f = bm.faces.new((vb[i], vb[j], vt[j], vt[i]))
        f.material_index = mat_idx
        f.smooth = False
    if cap_bot:
        f_bot = bm.faces.new(list(reversed(vb)))
        f_bot.material_index = mat_idx
        f_bot.smooth = False
    if cap_top:
        f_top = bm.faces.new(vt)
        f_top.material_index = mat_idx
        f_top.smooth = False


def _add_hex_baluster(
    bm: bmesh.types.BMesh,
    cx: float,
    sides: int = 6,
    mat_idx: int = 0,
) -> None:
    """Turned 6-sided coastal balustrade vase baluster (4 rings = 36 tris, zero hidden caps)."""
    # (z, rx, ry) chunky coastal masonry proportions matching ref-hero/ref-overview.
    rings_def = (
        (0.320, 0.080, 0.088),  # Base foot seated inside curb top (0.340)
        (0.505, 0.105, 0.115),  # Full sculpted coastal belly
        (0.790, 0.066, 0.074),  # Balanced pinched waist
        (1.020, 0.092, 0.102),  # Flared capital seated inside coping underside (1.000)
    )
    rings: list[list[bmesh.types.BMVert]] = []
    phase = math.pi / sides  # Align flat faces perpendicular to +/-X
    for z, rx, ry in rings_def:
        ring = []
        for s in range(sides):
            ang = phase + (2.0 * math.pi * s) / sides
            ring.append(bm.verts.new((cx + math.cos(ang) * rx, math.sin(ang) * ry, z)))
        rings.append(ring)
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for s in range(sides):
            sn = (s + 1) % sides
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mat_idx
            f.smooth = True


def _finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mats: list[bpy.types.Material],
    uv_scale: float = 0.50,
    ao_floor: float = 0.72,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=uv_scale)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    obj.data.update()
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=ao_floor, ao_blend=0.40, curv_blend=0.30, height_floor=0.42)
    return obj


def _build_body(coral_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()

    # 1. Continuous beveled coral-stone curb base wall (omit buried bottom & end caps).
    curb_profile = [
        (0.245, 0.000),
        (0.245, 0.250),
        (0.205, 0.340),
        (-0.205, 0.340),
        (-0.245, 0.250),
        (-0.245, 0.000),
    ]
    _extrude_x_profile(bm, -HALF_LEN, HALF_LEN, curb_profile, mat_idx=0, cap_x0=False, cap_x1=False, closed_profile=False)

    # 2. Stepped Art Deco piers: flush end half-piers at +/-4.00 and matching full center pier.
    pier_spans = (
        (-HALF_LEN, -END_PIER_IN, False, True),  # Left half-pier (flush outer seam at -4.00)
        (-CTR_PIER_HX, CTR_PIER_HX, True, True),  # Center full pier
        (END_PIER_IN, HALF_LEN, True, False),  # Right half-pier (flush outer seam at +4.00)
    )
    for x0, x1, inset_l, inset_r in pier_spans:
        sx0, sx1 = (x0 == -HALF_LEN), (x1 == HALF_LEN)
        # Stepped plinth base (z = 0.00..0.37, y = +/-0.295 -> beveled shoulder +/-0.268).
        _add_box_tier(bm, x0, x1, 0.295, 0.000, 0.295, 0.285, mat_idx=0, skip_x0=sx0, skip_x1=sx1)
        _add_box_tier(bm, x0, x1, 0.295, 0.285, 0.268, 0.370, mat_idx=0, cap_top=True, skip_x0=sx0, skip_x1=sx1)
        # Main pier shaft (z = 0.37..1.03, y = +/-0.260).
        _add_box_tier(bm, x0, x1, 0.260, 0.370, 0.260, 1.030, mat_idx=0, skip_x0=sx0, skip_x1=sx1)

        # Raised Art Deco vertical pilaster relief panel on front & back faces (zero hidden inner face).
        px0 = x0 + (0.060 if inset_l else 0.0)
        px1 = x1 - (0.060 if inset_r else 0.0)
        pz0, pz1 = 0.410, 0.990
        for sy in (-1.0, 1.0):
            y_in = sy * 0.258
            y_out = sy * 0.278
            v_in = [
                bm.verts.new((px0, y_in, pz0)),
                bm.verts.new((px1, y_in, pz0)),
                bm.verts.new((px1, y_in, pz1)),
                bm.verts.new((px0, y_in, pz1)),
            ]
            v_out = [
                bm.verts.new((px0, y_out, pz0)),
                bm.verts.new((px1, y_out, pz0)),
                bm.verts.new((px1, y_out, pz1)),
                bm.verts.new((px0, y_out, pz1)),
            ]
            if sy > 0.0:
                f_front = bm.faces.new(v_out)
                f_front.material_index = 0
                f_front.smooth = False
                for k in range(4):
                    if (k == 1 and not inset_r) or (k == 3 and not inset_l):
                        continue
                    kn = (k + 1) % 4
                    fs = bm.faces.new((v_in[k], v_in[kn], v_out[kn], v_out[k]))
                    fs.material_index = 0
                    fs.smooth = False
            else:
                f_front = bm.faces.new(list(reversed(v_out)))
                f_front.material_index = 0
                f_front.smooth = False
                for k in range(4):
                    if (k == 1 and not inset_r) or (k == 3 and not inset_l):
                        continue
                    kn = (k + 1) % 4
                    fs = bm.faces.new((v_out[k], v_out[kn], v_in[kn], v_in[k]))
                    fs.material_index = 0
                    fs.smooth = False

    # 3. Rhythmic sculpted hexagonal balusters across both 3.36 m bays (real see-through gaps!).
    for bay_x0, bay_x1 in ((-END_PIER_IN, -CTR_PIER_HX), (CTR_PIER_HX, END_PIER_IN)):
        step = (bay_x1 - bay_x0) / float(BALUSTERS_PER_BAY + 1)
        for i in range(1, BALUSTERS_PER_BAY + 1):
            _add_hex_baluster(bm, bay_x0 + step * i, sides=6, mat_idx=0)

    return _finalize_mesh("seawall_body", bm, [coral_mat], uv_scale=0.50, ao_floor=0.72)


def _build_trim(stucco_mat: bpy.types.Material, teal_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()

    # 1. Wide chamfered cream stucco coping rail spanning each bay (tucked 0.02 m into pier shafts).
    coping_profile = [
        (-0.236, 1.000),  # Drip soffit underside
        (0.236, 1.000),
        (0.236, 1.106),   # Crisp fascia band
        (0.200, 1.140),   # Sunlit top bevel shoulder
        (-0.200, 1.140),
        (-0.236, 1.106),
    ]
    for bx0, bx1 in ((-END_PIER_IN - 0.02, -CTR_PIER_HX + 0.02), (CTR_PIER_HX - 0.02, END_PIER_IN + 0.02)):
        _extrude_x_profile(bm, bx0, bx1, coping_profile, mat_idx=0, cap_x0=False, cap_x1=False)

    # 2. Subtle Art Deco coastal-teal reveal stripe along coping fascia (mat_idx=1, omit hidden back quad).
    for bx0, bx1 in ((-END_PIER_IN, -CTR_PIER_HX), (CTR_PIER_HX, END_PIER_IN)):
        for sy in (-1.0, 1.0):
            prof = [
                (sy * 0.235, 1.052),
                (sy * 0.242, 1.056),
                (sy * 0.242, 1.078),
                (sy * 0.235, 1.082),
            ]
            if sy < 0.0:
                prof.reverse()
            _extrude_x_profile(bm, bx0, bx1, prof, mat_idx=1, cap_x0=False, cap_x1=False, closed_profile=False)

    # 3. Matching stepped Art Deco pier caps + teal frieze reveal band below each cap.
    cap_spans = (
        (-HALF_LEN, -END_PIER_IN + 0.045),  # Left end pier cap
        (-CTR_PIER_HX - 0.045, CTR_PIER_HX + 0.045),  # Center pier cap
        (END_PIER_IN - 0.045, HALF_LEN),  # Right end pier cap
    )
    teal_spans = (
        (-HALF_LEN, -END_PIER_IN + 0.010),
        (-CTR_PIER_HX - 0.010, CTR_PIER_HX + 0.010),
        (END_PIER_IN - 0.010, HALF_LEN),
    )
    for x0, x1 in teal_spans:
        # Subtle coastal teal Art Deco collar band (z = 1.028..1.082, flush under cream cap neck).
        _add_box_tier(bm, x0, x1, 0.270, 1.028, 0.270, 1.082, mat_idx=1, cap_bot=True, skip_x0=(x0 == -HALF_LEN), skip_x1=(x1 == HALF_LEN))

    for x0, x1 in cap_spans:
        sx0, sx1 = (x0 == -HALF_LEN), (x1 == HALF_LEN)
        # Cream stucco lower necking ledge (z = 1.082..1.140).
        _add_box_tier(bm, x0, x1, 0.292, 1.082, 0.292, 1.140, mat_idx=0, cap_bot=True, skip_x0=sx0, skip_x1=sx1)
        # Wide overhanging chamfered Art Deco crown cap (z = 1.140..1.240, max y = +/-0.310 -> 0.62 m).
        _add_box_tier(bm, x0, x1, 0.310, 1.140, 0.310, 1.202, mat_idx=0, cap_bot=True, skip_x0=sx0, skip_x1=sx1)
        _add_box_tier(bm, x0, x1, 0.310, 1.202, 0.258, 1.240, mat_idx=0, cap_top=True, skip_x0=sx0, skip_x1=sx1)

    return _finalize_mesh("seawall_trim", bm, [stucco_mat, teal_mat], uv_scale=0.55, ao_floor=0.76)


def build_seawall_segment(out_dir: str) -> None:
    """Build and export ``<out_dir>/seawall_segment.glb``."""
    clear_scene()
    coral_mat = _build_coral_material()
    stucco_mat = _build_stucco_material()
    teal_mat = make_matte_dielectric_mat("mat_seawall_teal", hex_to_linear("#418c88"), roughness=0.74, metallic=0.0)

    body = _build_body(coral_mat)
    trim = _build_trim(stucco_mat, teal_mat)
    objs = [body, trim]
    reground_z0(objs)
    drop_unused_images()

    out_path = os.path.join(out_dir, "seawall_segment.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds(objs)
    print(
        f"SEAWALL_SEGMENT | objs={[o.name for o in objs]} | mats={len(bpy.data.materials)} | "
        f"tris={sum(tri_count(o) for o in objs)} "
        f"(body={tri_count(body)}, trim={tri_count(trim)}) | "
        f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | "
        f"bytes={os.path.getsize(out_path):,}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build seawall_segment.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_seawall_segment(os.path.abspath(args.out_dir))
