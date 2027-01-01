"""ARM-occluded PBR materials, crisp SDF marquee signage & CC0 courtyard plaza export for coastal_shop.glb."""

from __future__ import annotations

import os
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import SOURCES_DIR
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, text_dist, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")
TERRAZZO_DIR = os.path.join(SOURCES_DIR, "textures", "terrazzo_tiles")
TERRACOTTA_DIR = os.path.join(SOURCES_DIR, "textures", "terracotta_floor_tiles")

# UV V-bands for shop_walls_awning_pbr (1024x512). Generous band for crisp speckled terrazzo.
WV_CREAM = (0.02, 0.20)
WV_PEACH = (0.22, 0.38)
WV_TERRAZZO = (0.40, 0.68)
WV_WOOD = (0.70, 0.84)
WV_PLINTH = (0.86, 0.98)

# UV V-bands for shop_trim_glass_pbr (512x512).
TV_AWNING = (0.02, 0.24)
TV_TEAL = (0.26, 0.42)
TV_BRASS = (0.44, 0.60)
TV_HVAC = (0.62, 0.78)
TV_GLASS = (0.80, 0.98)


def _sample_band_tiled(src: np.ndarray, bh: int, w: int, tiles_x: int = 4) -> np.ndarray:
    """Nearest-area resample src into square tile (bh, w//tiles_x) and repeat across width (1:1 aspect!)."""
    tw = max(1, w // tiles_x)
    sh, sw = src.shape[0], src.shape[1]
    iy = (np.linspace(0, sh - 1, bh)).astype(np.int32)
    ix = (np.linspace(0, sw - 1, tw)).astype(np.int32)
    tile = src[np.ix_(iy, ix)]
    out = np.tile(tile, (1, tiles_x, 1))
    if out.shape[1] < w:
        out = np.pad(out, ((0, 0), (0, w - out.shape[1]), (0, 0)), mode="wrap")
    return out[:, :w, :]


def _fill_band_src(arr: np.ndarray, vr: tuple[float, float], src: np.ndarray, tiles_x: int = 4) -> None:
    h, w = arr.shape[0], arr.shape[1]
    y0, y1 = max(0, int(round(vr[0] * h))), min(h, int(round(vr[1] * h)))
    bh = max(1, y1 - y0)
    arr[y0:y1, :, :] = _sample_band_tiled(src, bh, w, tiles_x=tiles_x)


def _fill_band_raw(arr: np.ndarray, vr: tuple[float, float], val: np.ndarray) -> None:
    h = arr.shape[0]
    y0, y1 = max(0, int(round(vr[0] * h))), min(h, int(round(vr[1] * h)))
    arr[y0:y1, :, :] = val[y0:y1, :, :]


def _make_packed_arm_mat(
    name: str, diff: np.ndarray, arm: np.ndarray, nor: np.ndarray,
    nor_str: float = 0.72, *, arm_dim: int = 256, metallic_guard: float = 1.0, ext: str = "REPEAT",
) -> bpy.types.Material:
    d_img = pack_jpeg_image(f"{name}_diff", diff, "sRGB", quality=88)
    a_img = pack_jpeg_image(f"{name}_arm", arm, "Non-Color", quality=90)
    if arm_dim < max(arm.shape[0], arm.shape[1]):
        aw = min(arm_dim * 2, arm.shape[1]) if arm.shape[1] > arm.shape[0] else arm_dim
        a_img.scale(aw, min(arm_dim, arm.shape[0]))
        a_img.pack()
    n_img = pack_jpeg_image(f"{name}_nor_gl", clamp_nor_gl(nor, min_z=0.72), "Non-Color", quality=90)
    return make_arm_pbr_mat(name, d_img, a_img, n_img, normal_strength=nor_str, ext=ext, metallic_guard=metallic_guard)


def _wire_emission(mat: bpy.types.Material, img: bpy.types.Image, strength: float = 0.0) -> None:
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image == img), None)
    if tex is None:
        tc = next(n for n in nt.nodes if n.type == "TEX_COORD")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        tex.extension = "CLIP"
        nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


def export_plaza_textures(out_dir: str) -> None:
    """Export compact 512px CC0 terracotta_floor_tiles JPEGs for the shop plaza apron."""
    tex_dir = os.path.join(out_dir, "textures")
    os.makedirs(tex_dir, exist_ok=True)
    sz = 512
    tc_d = load_image_np(os.path.join(TERRACOTTA_DIR, "terracotta_floor_tiles_diffuse_1k.jpg"), "sRGB", sz, 3)
    tc_a = load_image_np(os.path.join(TERRACOTTA_DIR, "terracotta_floor_tiles_arm_1k.jpg"), "Non-Color", sz, 3)
    tc_n = load_image_np(os.path.join(TERRACOTTA_DIR, "terracotta_floor_tiles_nor_gl_1k.png"), "Non-Color", sz, 3)
    # Warm sunlit Miami courtyard limestone-terracotta tone (load_image_np(..., 'sRGB') is linear -> encode sRGB for JPEG).
    tc_srgb = np.power(np.clip(tc_d, 0.0, 1.0), 1.0 / 2.2)
    warm_d = clamp_dielectric_srgb(tc_srgb * np.array([1.08, 1.06, 1.02], np.float32) + np.array([0.08, 0.09, 0.09], np.float32))
    arm = np.stack((np.clip(tc_a[:, :, 0], 0.72, 1.0), np.clip(0.76 + tc_a[:, :, 1] * 0.16, 0.74, 0.92), np.zeros((sz, sz))), -1).astype(np.float32)
    nor = clamp_nor_gl(tc_n, min_z=0.68)
    for suffix, arr, cs, q in (("diff", warm_d, "sRGB", 86), ("arm", arm, "Non-Color", 88), ("nor", nor, "Non-Color", 88)):
        tmp = bpy.data.images.new(name=f"_plaza_{suffix}", width=sz, height=sz, alpha=False)
        rgba = np.ones((sz, sz, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr, 0.0, 1.0)
        tmp.pixels.foreach_set(rgba.ravel())
        tmp.filepath_raw = os.path.join(tex_dir, f"shop_plaza_{suffix}.jpg")
        tmp.file_format = "JPEG"
        settings = bpy.context.scene.render.image_settings
        old_fmt, old_q = settings.file_format, settings.quality
        settings.file_format, settings.quality = "JPEG", q
        try:
            tmp.save()
        finally:
            settings.file_format, settings.quality = old_fmt, old_q
        bpy.data.images.remove(tmp)


def build_shop_walls_mat() -> bpy.types.Material:
    """512px-tall x 1024px-wide atlas with 1:1 square-tiled CC0 stucco, terrazzo, walnut wood & coral plinth."""
    h, w = 512, 1024
    st_d = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 256, 3)
    st_a = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 256, 3)
    st_n = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256, 3)
    tz_d = load_image_np(os.path.join(TERRAZZO_DIR, "terrazzo_tiles_diffuse_1k.jpg"), "sRGB", 256, 3)
    tz_a = load_image_np(os.path.join(TERRAZZO_DIR, "terrazzo_tiles_arm_1k.jpg"), "Non-Color", 256, 3)
    tz_n = load_image_np(os.path.join(TERRAZZO_DIR, "terrazzo_tiles_nor_gl_1k.png"), "Non-Color", 256, 3)
    co_d = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 256, 3)
    co_n = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256, 3)

    sl = 0.2126 * st_d[:, :, 0] + 0.7152 * st_d[:, :, 1] + 0.0722 * st_d[:, :, 2]
    st_mottle = tileable_fbm(256, 256, 6, 6, 3, 29)[:, :, None]
    sl_var = np.clip((sl - sl.mean()) * 0.42, -0.055, 0.055)[:, :, None] + st_mottle * 0.055
    cl = 0.2126 * co_d[:, :, 0] + 0.7152 * co_d[:, :, 1] + 0.0722 * co_d[:, :, 2]
    cl_var = np.clip((cl - cl.mean()) * 0.40, -0.068, 0.068)[:, :, None]

    # Authentic walnut wood grain (vertical & subtle organic wave).
    wy, wx = np.mgrid[0:128, 0:256].astype(np.float32)
    wood_fbm = tileable_fbm(128, 256, 3, 18, 2, 41)
    wood_grain = np.sin(wx * 0.24 + wood_fbm * 4.5 + np.sin(wy * 0.09) * 1.4) * 0.5 + 0.5
    wood_src = hex_rgb_srgb("#5e391f")[None, None, :] * (1.0 - wood_grain[:, :, None] * 0.34) + hex_rgb_srgb("#8c5c34")[None, None, :] * (wood_grain[:, :, None] * 0.34)
    wood_nor = height_to_normal(wood_grain * 0.32, strength=1.4)

    cream_src = np.clip(hex_rgb_srgb("#e6dfd1")[None, None, :] * (1.0 + sl_var), 0.16, 0.90)
    peach_src = np.clip(hex_rgb_srgb("#d8a484")[None, None, :] * (1.0 + sl_var), 0.16, 0.88)
    # Warm cream speckled Miami terrazzo (1.75x chip contrast + satin sheen for warm specular bounce).
    tz_srgb = np.power(np.clip(tz_d, 0.0, 1.0), 1.0 / 2.2)
    tz_mean = tz_srgb.mean(axis=(0, 1), keepdims=True)
    tz_base = hex_rgb_srgb("#e2d2b8")[None, None, :]
    tz_hi = np.clip(tz_base * 0.52 + ((tz_srgb - tz_mean) * 1.75 + tz_mean) * 0.48 * np.array([1.14, 1.04, 0.90], np.float32), 0.18, 0.90)
    rng = np.random.default_rng(707)
    chips = (hex_rgb_srgb("#c46242"), hex_rgb_srgb("#3e484e"), hex_rgb_srgb("#3c8c84"), hex_rgb_srgb("#d8a86a"))
    for _ in range(210):
        cy_c, cx_c = int(rng.integers(0, 250)), int(rng.integers(0, 250))
        rh_c, rw_c = int(rng.integers(2, 6)), int(rng.integers(2, 6))
        tz_hi[cy_c : cy_c + rh_c, cx_c : cx_c + rw_c, :] = chips[int(rng.integers(0, 4))]
    tz_src = np.clip(tz_hi, 0.16, 0.90).astype(np.float32)
    plinth_src = hex_rgb_srgb("#b6a893")[None, None, :] * (1.0 + cl_var)

    diff = np.zeros((h, w, 3), np.float32)
    arm = np.zeros((h, w, 3), np.float32)
    nor = np.full((h, w, 3), [0.5, 0.5, 1.0], np.float32)

    _fill_band_src(diff, WV_CREAM, cream_src, tiles_x=6)
    _fill_band_src(diff, WV_PEACH, peach_src, tiles_x=6)
    _fill_band_src(diff, WV_TERRAZZO, tz_src, tiles_x=4)
    _fill_band_src(diff, WV_WOOD, wood_src, tiles_x=4)
    _fill_band_src(diff, WV_PLINTH, plinth_src, tiles_x=6)

    _fill_band_src(arm, WV_CREAM, np.stack((np.clip(st_a[:, :, 0], 0.78, 1.0), np.clip(0.84 + st_mottle[:, :, 0] * 0.12, 0.78, 0.94), np.zeros((256, 256))), -1), tiles_x=6)
    _fill_band_src(arm, WV_PEACH, np.stack((np.clip(st_a[:, :, 0], 0.76, 1.0), np.clip(0.82 + st_mottle[:, :, 0] * 0.12, 0.76, 0.92), np.zeros((256, 256))), -1), tiles_x=6)
    _fill_band_src(arm, WV_TERRAZZO, np.stack((np.clip(tz_a[:, :, 0], 0.74, 1.0), np.clip(0.24 + tz_a[:, :, 1] * 0.14, 0.24, 0.38), np.zeros((256, 256))), -1), tiles_x=4)
    _fill_band_src(arm, WV_WOOD, np.stack((np.full((128, 256), 0.88), np.full((128, 256), 0.48), np.zeros((128, 256))), -1), tiles_x=4)
    _fill_band_src(arm, WV_PLINTH, np.stack((np.full((256, 256), 0.84), np.clip(0.82 + cl_var[:, :, 0] * 0.5, 0.76, 0.94), np.zeros((256, 256))), -1), tiles_x=6)

    _fill_band_src(nor, WV_CREAM, st_n, tiles_x=6)
    _fill_band_src(nor, WV_PEACH, st_n, tiles_x=6)
    _fill_band_src(nor, WV_TERRAZZO, tz_n, tiles_x=4)
    _fill_band_src(nor, WV_WOOD, wood_nor, tiles_x=4)
    _fill_band_src(nor, WV_PLINTH, co_n, tiles_x=6)
    return _make_packed_arm_mat("shop_walls_awning_pbr", clamp_dielectric_srgb(diff), arm, nor, nor_str=0.85, arm_dim=256, metallic_guard=0.0)


def build_shop_trim_mat() -> bpy.types.Material:
    """512px UV-banded striped canvas awning, teal trim, bright brushed brass, HVAC metal & glass."""
    h, w = 512, 512
    tc_d = load_image_np(os.path.join(TERRACOTTA_DIR, "terracotta_floor_tiles_diffuse_1k.jpg"), "Non-Color", w, 3)
    tc_l = 0.2126 * tc_d[:, :, 0] + 0.7152 * tc_d[:, :, 1] + 0.0722 * tc_d[:, :, 2]
    weave = np.clip((tc_l - tc_l.mean()) * 0.22, -0.04, 0.04)[:, :, None]
    stripe_u = (np.linspace(0.0, 12.0, w, dtype=np.float32) % 1.0) < 0.50
    awning = np.where(stripe_u[None, :, None], hex_rgb_srgb("#c85a3e"), hex_rgb_srgb("#e6dfd1")) * (1.0 + weave)
    canvas_n = height_to_normal(np.sin(np.linspace(0, 80 * np.pi, w))[None, :] * 0.15 + np.sin(np.linspace(0, 80 * np.pi, h))[:, None] * 0.12, strength=0.85)
    brush = tileable_fbm(h, w, 4, 32, 2, 19)[:, :, None]

    diff = np.zeros((h, w, 3), np.float32)
    arm = np.zeros((h, w, 3), np.float32)
    nor = np.full((h, w, 3), [0.5, 0.5, 1.0], np.float32)
    _fill_band_raw(diff, TV_AWNING, clamp_dielectric_srgb(awning))
    _fill_band_raw(diff, TV_TEAL, clamp_dielectric_srgb(hex_rgb_srgb("#2e8c84")[None, None, :] * (1.0 + weave * 0.5)))
    _fill_band_raw(diff, TV_BRASS, np.clip(hex_rgb_srgb("#d4ab58")[None, None, :] * (0.94 + brush * 0.12), 0.15, 0.92))
    _fill_band_raw(diff, TV_HVAC, np.clip(hex_rgb_srgb("#b4bcc4")[None, None, :] * (0.92 + brush * 0.14), 0.15, 0.90))
    _fill_band_raw(diff, TV_GLASS, np.broadcast_to(hex_rgb_srgb("#1d2f42")[None, None, :], (h, w, 3)))

    _fill_band_raw(arm, TV_AWNING, np.stack((np.full((h, w), 0.90), np.full((h, w), 0.84), np.zeros((h, w))), -1))
    _fill_band_raw(arm, TV_TEAL, np.stack((np.full((h, w), 0.88), np.full((h, w), 0.50), np.full((h, w), 0.12)), -1))
    _fill_band_raw(arm, TV_BRASS, np.stack((np.full((h, w), 0.96), np.clip(0.20 + brush[:, :, 0] * 0.10, 0.18, 0.34), np.full((h, w), 0.92)), -1))
    _fill_band_raw(arm, TV_HVAC, np.stack((np.clip(0.76 + brush[:, :, 0] * 0.18, 0.68, 0.96), np.clip(0.32 + brush[:, :, 0] * 0.28, 0.26, 0.62), np.clip(0.46 + brush[:, :, 0] * 0.34, 0.38, 0.82)), -1))
    _fill_band_raw(arm, TV_GLASS, np.stack((np.full((h, w), 0.96), np.full((h, w), 0.06), np.full((h, w), 0.14)), -1))
    _fill_band_raw(nor, TV_AWNING, canvas_n)
    _fill_band_raw(nor, TV_BRASS, height_to_normal(brush[:, :, 0] * 0.16, strength=0.6))
    _fill_band_raw(nor, TV_HVAC, height_to_normal(brush[:, :, 0] * 0.24, strength=0.8))
    return _make_packed_arm_mat("shop_trim_glass_pbr", diff, arm, nor, nor_str=0.65, metallic_guard=1.0)


def build_shop_sign_mat() -> bpy.types.Material:
    """512x128 crisp vector-SDF matte-backed neon marquee reading 'PALM SURF & ESPRESSO'."""
    h, w = 128, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    diff = np.broadcast_to(hex_rgb_srgb("#10202c")[None, None, :], (h, w, 3)).copy()
    border_d = np.minimum(np.minimum(yy - 11.0, (h - 11.0) - yy), np.minimum(xx - 14.0, (w - 14.0) - xx))
    border_m = np.clip(1.0 - np.abs(border_d) / 5.2, 0.0, 1.0)
    coral = hex_rgb_srgb("#ff5c8a")
    diff = diff * (1.0 - border_m[:, :, None]) + np.array([0.28, 1.0, 0.96], np.float32)[None, None, :] * border_m[:, :, None]
    td = text_dist(h, w, "PALM SURF & ESPRESSO", x0=28.0, y0=36.0, cw=17.0, ch=56.0, pitch=22.8)
    txt_halo = np.clip(1.0 - td / 7.5, 0.0, 1.0) * 0.36
    txt_core = np.clip(1.0 - (td - 2.3) / 1.3, 0.0, 1.0)
    diff = np.clip(diff + coral[None, None, :] * txt_halo[:, :, None], 0.0, 1.0)
    diff = diff * (1.0 - txt_core[:, :, None]) + np.array([1.0, 0.52, 0.68], np.float32)[None, None, :] * txt_core[:, :, None]
    diff = np.flipud(diff)
    # Matte painted housing (roughness=0.84) kills blown-out golden-hour specular glare on '& ESP'!
    arm = np.stack((np.full((h, w), 0.96), np.full((h, w), 0.84), np.zeros((h, w))), -1).astype(np.float32)
    nor = np.full((h, w, 3), [0.5, 0.5, 1.0], np.float32)
    mat = _make_packed_arm_mat("shop_neon_marquee_pbr", diff, arm, nor, nor_str=0.20, arm_dim=128, metallic_guard=0.0, ext="CLIP")
    sign_img = bpy.data.images.get("shop_neon_marquee_pbr_diff")
    if sign_img is not None:
        _wire_emission(mat, sign_img, strength=0.0)
    return mat


def _paint_surf_posters_strip(qh: int, qw: int) -> np.ndarray:
    """Three distinct retro Miami surf posters side-by-side inside the TL quadrant (0 extra VRAM)."""
    strip = np.zeros((qh, qw, 3), np.float32)
    pw = qw // 3
    for idx in range(3):
        x_end = qw if idx == 2 else (idx + 1) * pw
        cw = x_end - idx * pw
        yy, xx = np.mgrid[0:qh, 0:cw].astype(np.float32)
        u, v = xx / max(1.0, cw - 1.0), yy / max(1.0, qh - 1.0)
        if idx == 0:
            img = hex_rgb_srgb("#f2b682")[None, None, :] * (1.0 - v[:, :, None]) + hex_rgb_srgb("#ffd9a0")[None, None, :] * v[:, :, None]
            img = np.where((np.hypot((u - 0.52) * 1.15, v - 0.40) < 0.22)[:, :, None], hex_rgb_srgb("#ff5c6e"), img)
            wy = 0.62 + 0.06 * np.sin(u * np.pi * 2.5)
            img = np.where((v > wy)[:, :, None], hex_rgb_srgb("#227c78"), img)
            img = np.where((np.abs(v - wy) < 0.03)[:, :, None], hex_rgb_srgb("#f4efe4"), img)
            palm = ((np.abs(u - (0.24 + 0.05 * np.sin(v * 3.0))) < 0.035) & (v > 0.28) & (v < 0.88)) | ((np.hypot((u - 0.26) * 0.9, (v - 0.26) * 2.1) < 0.24) & (v < 0.34))
            img = np.where(palm[:, :, None], hex_rgb_srgb("#18222a"), img)
        elif idx == 1:
            img = hex_rgb_srgb("#266f78")[None, None, :] * (1.0 - v[:, :, None]) + hex_rgb_srgb("#8fd2cc")[None, None, :] * v[:, :, None]
            img = np.where((np.hypot((u - 0.50) * 1.15, v - 0.26) < 0.16)[:, :, None], hex_rgb_srgb("#f5d484"), img)
            curl = np.hypot((u - 0.58) * 1.0, (v - 0.64) * 1.45)
            wave = (v > 0.55) | ((curl < 0.42) & (curl > 0.16) & (u < 0.72))
            img = np.where(wave[:, :, None], hex_rgb_srgb("#1a525e"), img)
            foam = (curl >= 0.16) & (curl <= 0.23) & (u < 0.64) & (v > 0.34)
            img = np.where(foam[:, :, None], hex_rgb_srgb("#ece6da"), img)
        else:
            img = hex_rgb_srgb("#e89a78")[None, None, :] * (1.0 - v[:, :, None]) + hex_rgb_srgb("#e4d6c2")[None, None, :] * v[:, :, None]
            board = (np.abs(u - 0.50) / np.maximum(0.04, 0.20 * np.sin(np.clip(v, 0.08, 0.92) * np.pi)) < 1.0) & (v > 0.12) & (v < 0.88)
            img = np.where(board[:, :, None], hex_rgb_srgb("#2e8c84"), img)
            stripe = board & (np.abs(v - 0.48) < 0.055)
            img = np.where(stripe[:, :, None], hex_rgb_srgb("#f4e8d2"), img)
            mid = board & (np.abs(u - 0.50) < 0.025)
            img = np.where(mid[:, :, None], hex_rgb_srgb("#d45a44"), img)
        border = (u < 0.07) | (u > 0.93) | (v < 0.06) | (v > 0.94)
        strip[:, idx * pw : x_end] = np.where(border[:, :, None], hex_rgb_srgb("#ece4d4"), img)
    return np.flipud(strip.astype(np.float32))


def _paint_menu_chalkboard(qh: int, qw: int) -> np.ndarray:
    """Crisp dark-slate espresso menu board with SDF 'ESPRESSO' header & 4 chalk rows."""
    img = np.broadcast_to(hex_rgb_srgb("#162228")[None, None, :], (qh, qw, 3)).copy()
    yy, xx = np.mgrid[0:qh, 0:qw].astype(np.float32)
    chalk = hex_rgb_srgb("#eee8da")
    coral = hex_rgb_srgb("#ff8a7a")
    td = text_dist(qh, qw, "ESPRESSO", x0=24.0, y0=16.0, cw=20.0, ch=28.0, pitch=26.5)
    hdr = np.clip(1.0 - (td - 1.8) / 1.4, 0.0, 1.0)
    img = img * (1.0 - hdr[:, :, None]) + coral[None, None, :] * hdr[:, :, None]
    div = (yy >= 52.0) & (yy <= 54.0) & (xx >= 22.0) & (xx <= qw - 22.0)
    img = np.where(div[:, :, None], chalk, img)
    for row_i, lw in enumerate((118.0, 96.0, 132.0, 108.0)):
        ry = 68.0 + row_i * 13.0
        left_bar = (yy >= ry) & (yy <= ry + 4.0) & (xx >= 26.0) & (xx <= 26.0 + lw)
        price_bar = (yy >= ry) & (yy <= ry + 4.0) & (xx >= qw - 54.0) & (xx <= qw - 26.0)
        img = np.where((left_bar | price_bar)[:, :, None], chalk * 0.88, img)
    b = (xx < 8) | (xx > qw - 9) | (yy < 8) | (yy > qh - 9)
    img = np.where(b[:, :, None], chalk * 0.65, img)
    return np.flipud(img.astype(np.float32))


def build_shop_interior_glow_mat() -> bpy.types.Material:
    """512x256 4-quadrant atlas: BL glass/amber, BR jukebox, TL retro surf poster, TR menu chalkboard."""
    h, w = 256, 512
    qh, qw = h // 2, w // 2
    yy, xx = np.mgrid[0:qh, 0:qw].astype(np.float32)
    u, v = xx / float(qw - 1), yy / float(qh - 1)
    glass_hi, glass_lo = hex_rgb_srgb("#2b4660"), hex_rgb_srgb("#142434")
    g_grad = np.clip(0.35 + 0.65 * v, 0.0, 1.0)[:, :, None]
    bl_diff = np.clip(glass_lo[None, None, :] * (1.0 - g_grad) + glass_hi[None, None, :] * g_grad, 0.0, 1.0)
    amber_hi, amber_lo = hex_rgb_srgb("#ffdfa0"), hex_rgb_srgb("#944e1a")
    # Vertical warm falloff + slatted blind folds + subtle lower sill shadow (eliminates flat yellow night windows).
    v_falloff = np.clip(0.28 + 0.72 * np.sin(v * np.pi * 0.82), 0.16, 1.0)
    slats = 0.78 + 0.22 * np.sin(v * np.pi * 16.0)
    curtain = np.clip((0.72 + 0.28 * np.cos(u * np.pi * 2.0)) * v_falloff * slats, 0.12, 1.0)
    bl_emit = np.clip(amber_lo[None, None, :] * (1.0 - curtain[:, :, None]) + amber_hi[None, None, :] * curtain[:, :, None], 0.0, 1.0) * (0.30 + 0.70 * curtain[:, :, None])
    ju = u[:, :, None]
    c_coral, c_cyan, c_amber = hex_rgb_srgb("#ff5c8a"), hex_rgb_srgb("#28e8e0"), hex_rgb_srgb("#ffd48a")
    br_rgb = np.where(ju < 0.5, c_coral * (1.0 - ju * 2.0) + c_cyan * (ju * 2.0),
                      c_cyan * (1.0 - (ju - 0.5) * 2.0) + c_amber * ((ju - 0.5) * 2.0))
    br_rgb = np.clip(br_rgb * (0.76 + 0.24 * np.sin(v * np.pi * 6.0)[:, :, None]), 0.0, 1.0)
    tl_poster = _paint_surf_posters_strip(qh, qw)
    tr_menu = _paint_menu_chalkboard(qh, qw)

    diff = np.zeros((h, w, 3), np.float32)
    emit = np.zeros((h, w, 3), np.float32)
    diff[:qh, :qw], emit[:qh, :qw] = bl_diff, bl_emit
    diff[:qh, qw:], emit[:qh, qw:] = br_rgb, br_rgb
    diff[qh:, :qw], emit[qh:, :qw] = tl_poster, tl_poster * 0.18
    diff[qh:, qw:], emit[qh:, qw:] = tr_menu, tr_menu * 0.22

    arm = np.stack((np.full((h, w), 0.96), np.full((h, w), 0.72), np.zeros((h, w))), -1).astype(np.float32)
    arm[:qh, :qw, 1], arm[:qh, :qw, 2] = 0.06, 0.04
    arm[:qh, qw:, 1] = 0.16
    nor = np.full((h, w, 3), [0.5, 0.5, 1.0], np.float32)
    mat = _make_packed_arm_mat("shop_interior_glow_pbr", diff, arm, nor, nor_str=0.1, arm_dim=128, metallic_guard=1.0, ext="CLIP")
    emit_img = pack_jpeg_image("shop_interior_glow_pbr_emit", emit, "sRGB", quality=88)
    _wire_emission(mat, emit_img, strength=0.0)
    return mat
