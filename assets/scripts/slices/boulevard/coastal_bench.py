"""Blender 5.3 builder for the Art Deco Vice Coast promenade bench (coastal_bench.glb).

Footprint (Blender Z-up -> glTF Y-up, front facing -Y Blender / +Z glTF):
- X in [-0.925, +0.925] (widthX = 1.850 m), Y in [-0.340, +0.340] (lengthZ = 0.680 m),
  Z in [0.000, 0.840] (minY = 0.000 m, heightY = 0.840 m).
Exports single mesh ``bench_body`` with 3 ARM-occluded Stylized PBR materials and <= 950 tris.
"""

from __future__ import annotations

import argparse, math, os, sys
import bmesh, bpy, numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_bevel_and_weighted_normals, apply_box_uv,
    bake_ao_cavity_height_vcol, clear_scene, drop_unused_images, export_glb,
    reground_z0, tri_count, world_bounds,
)
from lib.arm_materials import clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.texture_utils import fbm_tile, height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tile_noise

CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")
STANCHION_IN_X, STANCHION_OUT_X = 0.793, 0.914
CAP_IN_X, CAP_OUT_X = 0.785, 0.925
SLAT_HALF_X = 0.818  # Embedded 0.025 m cleanly inside stanchion stone cheeks


def _build_coral_mat() -> bpy.types.Material:
    diff = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 512)
    arm = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_arm_1k.jpg"), "Non-Color", 256)
    nor = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    rel = np.clip((luma - float(luma.mean())) * 0.42, -0.065, 0.055)[:, :, None]
    target = hex_rgb_srgb("#d4b8a0")[None, None, :]
    neutral = 0.30 * diff + 0.70 * np.repeat(luma[:, :, None], 3, axis=2)
    base_tint = neutral * (target / np.maximum(neutral.mean(axis=(0, 1), keepdims=True), 1e-4))
    tinted = np.clip(0.72 * (target + rel) + 0.28 * base_tint, 0.24, 0.87)
    ao = np.clip(0.75 + (arm[:, :, 0] - float(arm[:, :, 0].min())) * 0.27, 0.75, 1.0)
    rough = np.clip(0.89 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 0.35, 0.84, 0.94)
    return make_arm_pbr_mat(
        "mat_bench_coral",
        pack_jpeg_image("bench_coral_diff", tinted, "sRGB", 84),
        pack_jpeg_image("bench_coral_arm", np.stack((ao, rough, np.zeros_like(ao)), axis=-1), "Non-Color", 84),
        pack_rgb_png("bench_coral_nor_gl", clamp_nor_gl(nor, 0.65), "Non-Color", flip_y=True, verify=True),
        0.70,
    )


def _build_teak_mat() -> bpy.types.Material:
    h, w = 256, 512
    warp = fbm_tile(h, w, [(4, 2, 0.55), (8, 4, 0.30), (16, 8, 0.15)], seed=31)
    yy = np.linspace(0.0, 1.0, h, endpoint=False, dtype=np.float32)[:, None]
    rings = 0.5 + 0.5 * np.sin((yy * 14.0 + warp * 2.2) * (2.0 * math.pi))
    fibers = tile_noise(h, w, 64, 8, seed=79) * 0.35 + tile_noise(h, w, 128, 16, seed=113) * 0.20
    pores = np.clip(fibers + (rings - 0.5) * 0.55, -0.5, 0.5)
    base, dark, hi = hex_rgb_srgb("#8e623d")[None, None, :], hex_rgb_srgb("#6d4628")[None, None, :], hex_rgb_srgb("#a8784e")[None, None, :]
    t = np.clip(0.5 + pores * 0.85, 0.0, 1.0)[:, :, None]
    rgb = np.clip(np.where(t < 0.5, dark + (base - dark) * (t * 2.0), base + (hi - base) * ((t - 0.5) * 2.0)), 0.18, 0.85)
    h_arm = np.clip(0.5 + pores * 0.85, 0.0, 1.0)[::2, ::2]
    ao, rough = np.clip(0.80 + h_arm * 0.20, 0.78, 1.0), np.clip(0.54 - h_arm * 0.14, 0.40, 0.54)
    return make_arm_pbr_mat(
        "mat_bench_teak",
        pack_jpeg_image("bench_teak_diff", rgb, "sRGB", 86),
        pack_jpeg_image("bench_teak_arm", np.stack((ao, rough, np.zeros_like(ao)), axis=-1), "Non-Color", 86),
        pack_rgb_png("bench_teak_nor_gl", clamp_nor_gl(height_to_normal(h_arm, 1.55), 0.72), "Non-Color", flip_y=True, verify=True),
        0.62,
    )


def _build_bronze_mat() -> bpy.types.Material:
    brush = tile_noise(64, 64, 16, 4, seed=211) * 0.65 + tile_noise(64, 64, 32, 8, seed=251) * 0.35
    rgb = np.clip(hex_rgb_srgb("#8c6f4e")[None, None, :] * (1.0 + brush[:, :, None] * 0.22), 0.16, 0.82)
    arm_out = np.stack((np.clip(0.88 + brush * 0.14, 0.82, 1.0), np.clip(0.30 - brush * 0.10, 0.24, 0.36), np.full((64, 64), 0.80, dtype=np.float32)), axis=-1)
    return make_arm_pbr_mat(
        "mat_bench_bronze",
        pack_jpeg_image("bench_bronze_diff", rgb, "sRGB", 88),
        pack_jpeg_image("bench_bronze_arm", arm_out, "Non-Color", 88),
        pack_rgb_png("bench_bronze_nor_gl", clamp_nor_gl(height_to_normal(brush, 0.75), 0.80), "Non-Color", flip_y=True, verify=True),
        0.45,
    )


def _extrude_x(bm: bmesh.types.BMesh, x0: float, x1: float, prof: list[tuple[float, float]], mat_idx: int, cap0: bool = True, cap1: bool = True) -> None:
    v0 = [bm.verts.new((x0, y, z)) for y, z in prof]
    v1 = [bm.verts.new((x1, y, z)) for y, z in prof]
    n = len(prof)
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((v0[i], v1[i], v1[j], v0[j]))
        f.material_index, f.smooth = mat_idx, False
    if cap0:
        f0 = bm.faces.new(list(reversed(v0)))
        f0.material_index, f0.smooth = mat_idx, False
    if cap1:
        f1 = bm.faces.new(v1)
        f1.material_index, f1.smooth = mat_idx, False


def _chamfer_box(bm: bmesh.types.BMesh, x0: float, x1: float, y0: float, y1: float, z0: float, z1: float, ch: float, mat_idx: int, cap0: bool = True, cap1: bool = True) -> None:
    c = min(ch, (y1 - y0) * 0.30, (z1 - z0) * 0.30)
    _extrude_x(bm, x0, x1, [(y0 + c, z0), (y1 - c, z0), (y1, z0 + c), (y1, z1 - c), (y1 - c, z1), (y0 + c, z1), (y0, z1 - c), (y0, z0 + c)], mat_idx, cap0, cap1)


def _hex_cap_x(bm: bmesh.types.BMesh, x0: float, x1: float, cy: float, cz: float, r: float, mat_idx: int) -> None:
    prof = [(cy + math.cos(math.pi * i / 3.0) * r, cz + math.sin(math.pi * i / 3.0) * r) for i in range(6)]
    _extrude_x(bm, x0, x1, prof, mat_idx, cap0=(x0 < 0.0), cap1=(x0 > 0.0))


def _add_stanchion(bm: bmesh.types.BMesh, side: float) -> None:
    """Sculpted Art Deco coral-stone stanchion with chamfered arch cutout, pilasters, and armrest."""
    sx0, sx1 = (STANCHION_IN_X, STANCHION_OUT_X) if side > 0 else (-STANCHION_OUT_X, -STANCHION_IN_X)
    cx0, cx1 = (CAP_IN_X, CAP_OUT_X) if side > 0 else (-CAP_OUT_X, -CAP_IN_X)
    px0, px1 = (STANCHION_OUT_X - 0.002, 0.920) if side > 0 else (-0.920, -STANCHION_OUT_X + 0.002)

    # Stepped plinth feet (exact minZ = 0.000, span [-0.340, +0.340]).
    _chamfer_box(bm, cx0, cx1, -0.340, -0.118, 0.000, 0.092, 0.012, 0)
    _chamfer_box(bm, cx0, cx1, 0.118, 0.340, 0.000, 0.092, 0.012, 0)

    # Front leg column, reclined rear backrest column, and chamfered central arch bridge.
    _extrude_x(bm, sx0, sx1, [(-0.320, 0.088), (-0.140, 0.088), (-0.156, 0.130), (-0.156, 0.562), (-0.308, 0.562), (-0.308, 0.130)], 0)
    _extrude_x(bm, sx0, sx1, [(0.140, 0.088), (0.320, 0.088), (0.308, 0.130), (0.308, 0.435), (0.336, 0.778), (0.214, 0.778), (0.156, 0.435), (0.156, 0.130)], 0)
    _extrude_x(bm, sx0, sx1, [(-0.168, 0.250), (-0.108, 0.312), (-0.045, 0.338), (0.045, 0.338), (0.108, 0.312), (0.168, 0.250), (0.168, 0.405), (0.060, 0.415), (-0.040, 0.425), (-0.168, 0.426)], 0, False, False)

    # Swept Art Deco armrest cap rail & stepped backrest crown (exact maxZ = 0.840).
    _extrude_x(bm, cx0, cx1, [(-0.336, 0.558), (0.228, 0.558), (0.228, 0.620), (0.200, 0.628), (-0.306, 0.628), (-0.336, 0.598)], 0)
    _chamfer_box(bm, cx0, cx1, 0.204, 0.340, 0.772, 0.808, 0.008, 0)
    _chamfer_box(bm, cx0 + 0.012, cx1 - 0.012, 0.220, 0.326, 0.804, 0.840, 0.010, 0)

    # Raised outer pilaster fins (0.920) & proud bronze bolt medallions (0.925, zero z-fighting).
    _chamfer_box(bm, px0, px1, -0.278, -0.188, 0.145, 0.530, 0.008, 0, cap0=(side < 0), cap1=(side > 0))
    _chamfer_box(bm, px0, px1, 0.194, 0.284, 0.145, 0.520, 0.008, 0, cap0=(side < 0), cap1=(side > 0))
    mx0, mx1 = (0.916, CAP_OUT_X) if side > 0 else (-CAP_OUT_X, -0.916)
    _hex_cap_x(bm, mx0, mx1, -0.233, 0.435, 0.018, 2)
    _hex_cap_x(bm, mx0, mx1, 0.239, 0.435, 0.018, 2)


def _add_teak_slat(bm: bmesh.types.BMesh, cy: float, cz: float, w: float, t: float, pitch_deg: float) -> None:
    """Beveled teak slat extruded along X (omits hidden caps embedded inside stone stanchions)."""
    hw, ht, ch = w * 0.5, t * 0.5, 0.006
    pts = [(-hw + ch, -ht), (hw - ch, -ht), (hw, -ht + ch), (hw, ht - ch), (hw - ch, ht), (-hw + ch, ht), (-hw, ht - ch), (-hw, -ht + ch)]
    ang = math.radians(pitch_deg)
    ca, sa = math.cos(ang), math.sin(ang)
    _extrude_x(bm, -SLAT_HALF_X, SLAT_HALF_X, [(cy + ly * ca - lz * sa, cz + ly * sa + lz * ca) for ly, lz in pts], 1, False, False)


def _add_bronze_hardware(bm: bmesh.types.BMesh) -> None:
    """Contoured inner side brackets, structural underside cross-brace bar, and slat cradles."""
    _chamfer_box(bm, -SLAT_HALF_X, SLAT_HALF_X, -0.052, 0.016, 0.340, 0.386, 0.008, 2, False, False)
    for side in (-1.0, 1.0):
        bx0, bx1 = (STANCHION_IN_X - 0.014, STANCHION_IN_X + 0.004) if side > 0 else (-STANCHION_IN_X - 0.004, -STANCHION_IN_X + 0.014)
        _extrude_x(bm, bx0, bx1, [(-0.242, 0.398), (0.165, 0.376), (0.165, 0.408), (-0.242, 0.428)], 2, cap0=(side > 0), cap1=(side < 0))
        _extrude_x(bm, bx0, bx1, [(0.180, 0.468), (0.208, 0.468), (0.312, 0.788), (0.284, 0.788)], 2, cap0=(side > 0), cap1=(side < 0))
        hx0, hx1 = (bx0 - 0.008, bx0) if side > 0 else (bx1, bx1 + 0.008)
        _hex_cap_x(bm, hx0, hx1, -0.185, 0.412, 0.011, 2)
        _hex_cap_x(bm, hx0, hx1, 0.120, 0.396, 0.011, 2)
    for rx in (-0.28, 0.28):
        _extrude_x(bm, rx - 0.016, rx + 0.016, [(-0.215, 0.412), (-0.045, 0.382), (0.145, 0.386), (0.145, 0.406), (-0.030, 0.419), (-0.215, 0.428)], 2)


def build_coastal_bench(out_dir: str) -> None:
    """Build and export ``<out_dir>/coastal_bench.glb``."""
    clear_scene()
    mats = (_build_coral_mat(), _build_teak_mat(), _build_bronze_mat())
    bm = bmesh.new()
    _add_stanchion(bm, -1.0)
    _add_stanchion(bm, 1.0)
    for slat in (
        (-0.222, 0.440, 0.080, 0.032, 9.0), (-0.126, 0.442, 0.080, 0.032, 2.0),
        (-0.030, 0.435, 0.080, 0.032, -4.0), (0.064, 0.426, 0.078, 0.032, -7.0),
        (0.154, 0.418, 0.076, 0.032, -10.0),
        (0.206, 0.514, 0.072, 0.028, 78.0), (0.233, 0.602, 0.072, 0.028, 74.0),
        (0.264, 0.690, 0.072, 0.028, 71.0), (0.296, 0.774, 0.072, 0.028, 69.0),
    ):
        _add_teak_slat(bm, *slat)
    _add_bronze_hardware(bm)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=0.85)
    me = bpy.data.meshes.new("bench_body")
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new("bench_body", me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=85)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=0.72)
    reground_z0([obj])
    drop_unused_images()

    out_path = os.path.join(out_dir, "coastal_bench.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds([obj])
    print(
        f"COASTAL_BENCH | objs={[obj.name]} | mats={len(bpy.data.materials)} | tris={tri_count(obj)} | "
        f"dims=({bmax[0] - bmin[0]:.3f}, {bmax[1] - bmin[1]:.3f}, {bmax[2] - bmin[2]:.3f}) | "
        f"bytes={os.path.getsize(out_path):,}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build coastal_bench.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    build_coastal_bench(os.path.abspath(_parse_args().out_dir))
