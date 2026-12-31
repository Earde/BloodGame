"""Seamless CC0 PBR material synthesis for fire_hydrant.glb (crimson iron + gunmetal hardware)."""

from __future__ import annotations

import math
import os
import sys

import bpy
import numpy as np

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.arm_materials import clamp_dielectric_srgb, make_arm_pbr_mat
from lib.blender_utils import SOURCES_DIR
from lib.texture_utils import height_to_normal, load_image_np, pack_rgb_png, tileable_fbm

SOURCE_TEX_DIR = os.path.join(SOURCES_DIR, "fire_hydrant", "textures")


def _make_seamless_tile(patch: "np.ndarray", out_size: int) -> "np.ndarray":
    """Turn an arbitrary rectangular texture crop into a clean seamless square tile."""
    h, w, c = patch.shape
    # Crop centered square to preserve aspect ratio without stretching grain.
    s = min(h, w)
    y0 = (h - s) // 2
    x0 = (w - s) // 2
    sq = patch[y0 : y0 + s, x0 : x0 + s]

    # Nearest-neighbor/bilinear resample via numpy index grid to out_size.
    yi = (np.linspace(0, s - 1, out_size)).astype(np.float32)
    xi = (np.linspace(0, s - 1, out_size)).astype(np.float32)
    y_lo = np.floor(yi).astype(np.int32)
    x_lo = np.floor(xi).astype(np.int32)
    y_hi = np.minimum(s - 1, y_lo + 1)
    x_hi = np.minimum(s - 1, x_lo + 1)
    fy = (yi - y_lo)[:, None, None]
    fx = (xi - x_lo)[None, :, None]
    top = sq[y_lo][:, x_lo] * (1.0 - fx) + sq[y_lo][:, x_hi] * fx
    bot = sq[y_hi][:, x_lo] * (1.0 - fx) + sq[y_hi][:, x_hi] * fx
    tile = top * (1.0 - fy) + bot * fy

    # Half-period shifted cosine crossfade eliminates wrap seams completely.
    shift = np.roll(np.roll(tile, out_size // 2, axis=0), out_size // 2, axis=1)
    u = np.linspace(0.0, 2.0 * math.pi, out_size, endpoint=False, dtype=np.float32)
    wx = (0.5 - 0.5 * np.cos(u))[None, :]
    wy = (0.5 - 0.5 * np.cos(u))[:, None]
    blend = np.clip((wx * wy) ** 0.75, 0.0, 1.0)[:, :, None]
    return (tile * blend + shift * (1.0 - blend)).astype(np.float32)


def _highpass_normal(nor_tile: "np.ndarray", gain: float = 1.65) -> "np.ndarray":
    """Remove macro curvature bias from an atlas normal patch, keeping crisp micro-relief."""
    nx = nor_tile[:, :, 0] * 2.0 - 1.0
    ny = nor_tile[:, :, 1] * 2.0 - 1.0
    # Subtract smooth global mean gradient so cylindrical/curved atlas islands flatten cleanly.
    nx = (nx - float(nx.mean())) * gain
    ny = (ny - float(ny.mean())) * gain
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    return np.clip(
        np.stack((nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5), axis=-1),
        0.0,
        1.0,
    ).astype(np.float32)


def _clamp_dielectric_luma(rgb: "np.ndarray") -> "np.ndarray":
    return clamp_dielectric_srgb(rgb)


def _build_crimson_cast_iron_maps(
    diff_src: "np.ndarray",
    arm_src: "np.ndarray",
    nor_src: "np.ndarray",
) -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image]:
    """Synthesize seamless 512x512 Vice Coast crimson #b82e2a cast-iron PBR maps."""
    h, w, _ = diff_src.shape
    # Blender bottom-up: lower-left painted barrel island occupies ~x[0.02,0.13], y[0.07,0.30].
    x0, x1 = int(w * 0.025), int(w * 0.135)
    y0, y1 = int(h * 0.08), int(h * 0.29)
    # Fallback search if atlas layout ever differs.
    patch_d = diff_src[y0:y1, x0:x1]
    if float(patch_d[:, :, 0].mean() - patch_d[:, :, 2].mean()) < 0.12:
        x0, x1 = int(w * 0.33), int(w * 0.44)
        y0, y1 = int(h * 0.10), int(h * 0.28)
        patch_d = diff_src[y0:y1, x0:x1]
    assert float(patch_d[:, :, 0].mean()) > float(patch_d[:, :, 2].mean()) + 0.10, "Red paint crop mismatch"

    size = 512
    d_tile = _make_seamless_tile(patch_d, size)
    a_tile = _make_seamless_tile(arm_src[y0:y1, x0:x1], size)
    n_tile = _highpass_normal(_make_seamless_tile(nor_src[y0:y1, x0:x1], size), gain=1.45)

    # Layer subtle multi-scale cast-iron grain & coastal wear mottling for close-up richness.
    fbm_macro = tileable_fbm(size, size, freq_y=6, freq_x=6, octaves=4, seed=41)
    fbm_pit = tileable_fbm(size, size, freq_y=24, freq_x=24, octaves=3, seed=73)
    # Normalize source brightness variations around mean, re-grade to deep Vice Coast crimson
    # that stays rich saturated red (never salmon/coral) under warm sunset AgX key light.
    lum = 0.2126 * d_tile[:, :, 0] + 0.7152 * d_tile[:, :, 1] + 0.0722 * d_tile[:, :, 2]
    rel = np.clip(lum / max(1e-4, float(lum.mean())), 0.70, 1.26)
    base_crimson = np.array([0.640, 0.112, 0.102], dtype=np.float32)  # rich crimson cast-iron (#b82e2a under AgX)
    grime_tint = np.array([0.21, 0.065, 0.060], dtype=np.float32)
    # Tight crisp primer flecks only on sharpest high-noise peaks so paint never washes chalky pink.
    wear_chip = np.clip((fbm_macro + 0.28 * fbm_pit - 0.23) / 0.16, 0.0, 1.0)
    grime = np.clip((-fbm_macro - 0.08) / 0.28, 0.0, 1.0)

    rgb = base_crimson[None, None, :] * (rel[:, :, None] * (0.97 + 0.09 * fbm_macro[:, :, None]))
    rgb = rgb * (1.0 - grime[:, :, None] * 0.24) + grime_tint[None, None, :] * (grime[:, :, None] * 0.24)
    chip_col = np.array([0.46, 0.42, 0.40], dtype=np.float32)
    rgb = rgb * (1.0 - wear_chip[:, :, None] * 0.14) + chip_col[None, None, :] * (wear_chip[:, :, None] * 0.14)
    rgb = _clamp_dielectric_luma(rgb)

    # ARM: clean satin painted cast-iron rough 0.36..0.50 (metal 0.14..0.24), subtle crevice AO.
    ao_raw = np.clip(a_tile[:, :, 0], 0.56, 1.0)
    ao = np.clip(ao_raw * (0.92 + 0.10 * fbm_macro) - grime * 0.14, 0.46, 1.0)
    rough_src = a_tile[:, :, 1]
    rough_var = np.clip((rough_src - float(rough_src.mean())) * 0.35 + fbm_pit * 0.10 + grime * 0.06, -0.07, 0.08)
    rough = np.clip(0.42 + rough_var, 0.36, 0.50)
    metal = np.clip(0.14 + wear_chip * 0.10, 0.14, 0.24)
    arm = np.stack((ao, rough, metal), axis=-1).astype(np.float32)

    # Blend crisp sand-cast iron stipple into real atlas normal map.
    pit_nor = height_to_normal(fbm_pit * 0.55 + fbm_macro * 0.20, strength=2.6)
    nx = (n_tile[:, :, 0] * 2.0 - 1.0) * 0.55 + (pit_nor[:, :, 0] * 2.0 - 1.0) * 0.65
    ny = (n_tile[:, :, 1] * 2.0 - 1.0) * 0.55 + (pit_nor[:, :, 1] * 2.0 - 1.0) * 0.65
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nor = np.clip(
        np.stack((nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5), axis=-1),
        0.0,
        1.0,
    ).astype(np.float32)

    return (
        pack_rgb_png("hydrant_crimson_diff", rgb, colorspace="sRGB", verify=True),
        pack_rgb_png("hydrant_crimson_arm", arm, colorspace="Non-Color", verify=True),
        pack_rgb_png("hydrant_crimson_nor_gl", nor, colorspace="Non-Color", verify=True),
    )


def _build_gunmetal_maps(
    diff_src: "np.ndarray",
    arm_src: "np.ndarray",
    nor_src: "np.ndarray",
) -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image]:
    """Synthesize seamless 256x256 bare gunmetal/galvanized steel PBR maps from atlas steel."""
    h, w, _ = diff_src.shape
    # Upper-center brushed bare-steel band in Blender bottom-up coordinates: x[0.35,0.47], y[0.80,0.88].
    x0, x1 = int(w * 0.355), int(w * 0.465)
    y0, y1 = int(h * 0.805), int(h * 0.875)
    patch_d = diff_src[y0:y1, x0:x1]
    if float(abs(patch_d[:, :, 0].mean() - patch_d[:, :, 2].mean())) > 0.12:
        x0, x1 = int(w * 0.54), int(w * 0.64)
        y0, y1 = int(h * 0.805), int(h * 0.875)
        patch_d = diff_src[y0:y1, x0:x1]

    size = 256
    d_tile = _make_seamless_tile(patch_d, size)
    a_tile = _make_seamless_tile(arm_src[y0:y1, x0:x1], size)
    n_tile = _highpass_normal(_make_seamless_tile(nor_src[y0:y1, x0:x1], size), gain=1.2)

    fbm = tileable_fbm(size, size, freq_y=12, freq_x=12, octaves=3, seed=109)
    lum = 0.2126 * d_tile[:, :, 0] + 0.7152 * d_tile[:, :, 1] + 0.0722 * d_tile[:, :, 2]
    rel = np.clip(lum / max(1e-4, float(lum.mean())), 0.76, 1.24)
    # Darker weathered gunmetal iron for crisp bolts, chains & top operating collar (matches ref-detail.jpg).
    base_steel = np.array([0.33, 0.35, 0.38], dtype=np.float32)
    rgb = np.clip(base_steel[None, None, :] * (rel[:, :, None] + fbm[:, :, None] * 0.16), 0.18, 0.62).astype(np.float32)

    ao = np.clip(a_tile[:, :, 0] * 0.85 + 0.15, 0.48, 1.0)
    rough = np.clip(0.285 + fbm * 0.095 + (a_tile[:, :, 1] - float(a_tile[:, :, 1].mean())) * 0.22, 0.24, 0.34)
    metal = np.clip(0.85 + fbm * 0.06, 0.80, 0.92)
    arm = np.stack((ao, rough, metal), axis=-1).astype(np.float32)

    pit_nor = height_to_normal(fbm, strength=1.5)
    nx = (n_tile[:, :, 0] * 2.0 - 1.0) * 0.45 + (pit_nor[:, :, 0] * 2.0 - 1.0) * 0.50
    ny = (n_tile[:, :, 1] * 2.0 - 1.0) * 0.45 + (pit_nor[:, :, 1] * 2.0 - 1.0) * 0.50
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nor = np.clip(
        np.stack((nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5), axis=-1),
        0.0,
        1.0,
    ).astype(np.float32)

    return (
        pack_rgb_png("hydrant_gunmetal_diff", rgb, colorspace="sRGB", verify=True),
        pack_rgb_png("hydrant_gunmetal_arm", arm, colorspace="Non-Color", verify=True),
        pack_rgb_png("hydrant_gunmetal_nor_gl", nor, colorspace="Non-Color", verify=True),
    )


def build_hydrant_materials() -> tuple[bpy.types.Material, bpy.types.Material]:
    if np is None:
        raise RuntimeError("numpy is required to build fire_hydrant textures")
    diff_src = load_image_np(os.path.join(SOURCE_TEX_DIR, "fire_hydrant_diff_1k.jpg"), colorspace="sRGB", channels=3)
    arm_src = load_image_np(os.path.join(SOURCE_TEX_DIR, "fire_hydrant_arm_1k.jpg"), colorspace="Non-Color", channels=3)
    nor_src = load_image_np(os.path.join(SOURCE_TEX_DIR, "fire_hydrant_nor_gl_1k.jpg"), colorspace="Non-Color", channels=3)

    c_diff, c_arm, c_nor = _build_crimson_cast_iron_maps(diff_src, arm_src, nor_src)
    g_diff, g_arm, g_nor = _build_gunmetal_maps(diff_src, arm_src, nor_src)

    mat_crimson = make_arm_pbr_mat("hydrant_crimson_iron", c_diff, c_arm, c_nor, normal_strength=1.65, double_sided=True)
    mat_gunmetal = make_arm_pbr_mat("hydrant_gunmetal_hardware", g_diff, g_arm, g_nor, normal_strength=1.05, double_sided=True)
    return mat_crimson, mat_gunmetal
