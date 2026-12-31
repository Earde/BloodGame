"""Procedural PBR textures, SDF neon signage, and ARM-occluded materials for deco_hotel.glb."""

from __future__ import annotations

import os
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import SOURCES_DIR
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")

# UV V-band layout for mat_hotel_walls (matches _UV_WALLS in deco_hotel.py).
WV_CORAL = (0.03, 0.31)
WV_CREAM = (0.37, 0.65)
WV_MINT = (0.69, 0.85)
WV_ROOF = (0.89, 0.97)

# UV V-band layout for mat_hotel_trim (matches _UV_TRIM in deco_hotel.py).
TV_MINT = (0.03, 0.16)
TV_CREAM = (0.21, 0.34)
TV_CORAL = (0.39, 0.52)
TV_BRASS = (0.57, 0.70)
TV_TERRA = (0.75, 0.87)
TV_METAL = (0.91, 0.97)

_GLYPHS: dict[str, list[tuple[float, float, float, float]]] = {
    "H": [(0.16, 0.0, 0.16, 1.0), (0.84, 0.0, 0.84, 1.0), (0.16, 0.48, 0.84, 0.48)],
    "O": [
        (0.32, 0.0, 0.68, 0.0), (0.68, 0.0, 0.86, 0.20), (0.86, 0.20, 0.86, 0.80),
        (0.86, 0.80, 0.68, 1.0), (0.68, 1.0, 0.32, 1.0), (0.32, 1.0, 0.14, 0.80),
        (0.14, 0.80, 0.14, 0.20), (0.14, 0.20, 0.32, 0.0),
    ],
    "T": [(0.10, 0.0, 0.90, 0.0), (0.50, 0.0, 0.50, 1.0)],
    "E": [(0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.86, 0.0), (0.18, 0.48, 0.74, 0.48), (0.18, 1.0, 0.86, 1.0)],
    "L": [(0.18, 0.0, 0.18, 1.0), (0.18, 1.0, 0.86, 1.0)],
    "P": [
        (0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.68, 0.0), (0.68, 0.0, 0.86, 0.16),
        (0.86, 0.16, 0.86, 0.38), (0.86, 0.38, 0.68, 0.52), (0.68, 0.52, 0.18, 0.52),
    ],
    "A": [(0.12, 1.0, 0.50, 0.0), (0.88, 1.0, 0.50, 0.0), (0.26, 0.66, 0.74, 0.66)],
    "M": [(0.12, 1.0, 0.12, 0.0), (0.12, 0.0, 0.50, 0.56), (0.88, 0.0, 0.50, 0.56), (0.88, 0.0, 0.88, 1.0)],
    "S": [
        (0.84, 0.14, 0.66, 0.0), (0.66, 0.0, 0.32, 0.0), (0.32, 0.0, 0.16, 0.16),
        (0.16, 0.16, 0.16, 0.34), (0.16, 0.34, 0.34, 0.48), (0.34, 0.48, 0.68, 0.52),
        (0.68, 0.52, 0.84, 0.68), (0.84, 0.68, 0.84, 0.84), (0.84, 0.84, 0.66, 1.0),
        (0.66, 1.0, 0.32, 1.0), (0.32, 1.0, 0.14, 0.84),
    ],
}


def _vertical_text_dist(
    h: int, w: int, word: str, cx: float, y0: float, ch: float, cw: float, pitch: float
) -> np.ndarray:
    """Compute signed-like Euclidean distance to a vertical column of glyphs."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.full((h, w), 1e9, np.float32)
    x0 = cx - cw * 0.5
    for idx, char in enumerate(word):
        cy0 = y0 + idx * pitch
        for ax, ay, bx, by in _GLYPHS.get(char, ()):
            px0, py0 = x0 + ax * cw, cy0 + ay * ch
            dx, dy = (bx - ax) * cw, (by - ay) * ch
            t = np.clip(((xx - px0) * dx + (yy - py0) * dy) / max(1e-6, dx * dx + dy * dy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (px0 + t * dx), yy - (py0 + t * dy)))
    return dist


def _wire_emission(
    mat: bpy.types.Material, img: bpy.types.Image, strength: float, ext: str = "REPEAT"
) -> None:
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image == img), None)
    if tex is None:
        tc = next(n for n in nt.nodes if n.type == "TEX_COORD")
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        tex.extension = ext
        nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


def _load_stucco_luma(path: str, dim: int) -> np.ndarray:
    arr = load_image_np(path, "Non-Color", dim)
    return 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]


def build_hotel_walls_mat() -> bpy.types.Material:
    """512px coral/cream/mint stucco + roof deck atlas backed by CC0 white_stucco_02."""
    h, w = 512, 512
    sl = _load_stucco_luma(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), w)
    sa = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", w)
    sn = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)
    cl = _load_stucco_luma(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), w)
    sl_c = np.clip((sl - sl.mean()) * 0.42, -0.055, 0.055)
    cl_c = np.clip((cl - cl.mean()) * 0.22, -0.04, 0.04)
    stucco_r = np.clip(0.84 + (sa[:, :, 1] - sa[:, :, 1].mean()) * 0.16, 0.80, 0.90)
    stucco_ao = np.clip(0.91 + sa[:, :, 0] * 0.09, 0.90, 1.0)

    # Note: image row 0 is TOP (V=1.0), row h-1 is BOTTOM (V=0.0). Build in V-top-down then flipud.
    diff = np.empty((h, w, 3), np.float32)
    arm = np.empty((h, w, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)

    bands = (
        (slice(0, 174), "#d88e7c", 0.84, sl_c + cl_c * 0.48),
        (slice(174, 348), "#e0d5be", 0.85, sl_c),
        (slice(348, 450), "#7eb8ab", 0.84, sl_c * 0.88),
    )
    for rsl, hx, base_r, tex in bands:
        n_rows = rsl.stop - rsl.start
        diff[rsl] = hex_rgb_srgb(hx)[None, None, :] + tex[rsl, :, None]
        r_ch = np.clip(base_r + (stucco_r[rsl] - 0.84), 0.78, 0.91)
        arm[rsl] = np.stack((stucco_ao[rsl], r_ch, np.zeros((n_rows, w), np.float32)), -1)

    rn = tileable_fbm(62, w, 10, 20, 3, 59)
    diff[450:] = hex_rgb_srgb("#78736c")[None, None, :] + rn[:, :, None] * 0.08
    arm[450:] = np.stack(
        (np.clip(0.82 + rn * 0.14, 0.76, 0.96), np.full((62, w), 0.92, np.float32), np.zeros((62, w), np.float32)),
        -1,
    )
    nor[:225] = clamp_nor_gl(sn[:225], 0.72)
    nor[225:] = clamp_nor_gl(height_to_normal(rn[::2, ::2], 1.1), 0.76)

    # Flip vertically so row 0 in our band array sits at V=0 (bottom of UV space).
    diff_v, arm_v, nor_v = np.flipud(diff), np.flipud(arm)[::2, ::2], np.flipud(nor)
    diff_img = pack_jpeg_image("hotel_walls_diff", np.flipud(clamp_dielectric_srgb(diff_v)), "sRGB", 88)
    arm_img = pack_rgb_png("hotel_walls_arm", arm_v, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("hotel_walls_nor_gl", nor_v, "Non-Color", flip_y=False, verify=True)
    return make_arm_pbr_mat("mat_hotel_walls", diff_img, arm_img, nor_img, 0.62, zero_emission=True)


def build_hotel_trim_mat() -> bpy.types.Material:
    """512px Art Deco trim atlas: mint, cream, coral, brushed brass, speckled terrazzo, dark metal."""
    h, w = 512, 512
    diff = np.empty((h, w, 3), np.float32)
    arm = np.empty((h, w, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)
    fine = tileable_fbm(h, w, 8, 8, 3, 73)
    brush = tileable_fbm(92, w, 2, 40, 2, 23)

    # Build indexed bottom-to-top in UV (0 = V=0, h = V=1) via explicit slices, then flipud for PNG.
    bands = (
        (slice(0, 92), "#8ec4b8", 0.94, 0.74, 0.0, fine[:92] * 0.045),
        (slice(92, 184), "#dfd4be", 0.95, 0.76, 0.0, fine[92:184] * 0.045),
        (slice(184, 276), "#d68474", 0.94, 0.72, 0.0, fine[184:276] * 0.045),
        (slice(276, 368), "#cfb074", 0.96, 0.28, 0.78, brush * 0.065),
        (slice(460, 512), "#667880", 0.95, 0.36, 0.42, fine[460:] * 0.032),
    )
    for sl, hx, ao, rough, metal, nv in bands:
        nh = nv.shape[0]
        diff[sl] = hex_rgb_srgb(hx)[None, None, :] + nv[:, :, None]
        r_var = np.clip(rough + nv * 0.8, 0.16, 0.94)
        arm[sl] = np.stack((np.full((nh, w), ao, np.float32), r_var, np.full((nh, w), metal, np.float32)), -1)

    # Speckled terrazzo plinth band (rows 368..460, V in [0.72, 0.90]).
    th = 92
    rng = np.random.default_rng(104)
    terra = np.broadcast_to(hex_rgb_srgb("#b8b2a6"), (th, w, 3)).copy() + fine[368:460, :, None] * 0.05
    chip_pal = [hex_rgb_srgb(c) for c in ("#d9cbb6", "#8d8479", "#c98f80", "#89afa5", "#6a645d")]
    yy_t, xx_t = np.mgrid[0:th, 0:w].astype(np.float32)
    terra_r = np.full((th, w), 0.56, np.float32)
    for _ in range(340):
        cx, cy = float(rng.uniform(0, w)), float(rng.uniform(0, th))
        rx, ry = float(rng.uniform(2.0, 5.8)), float(rng.uniform(1.8, 4.6))
        d = ((xx_t - cx) / rx) ** 2 + ((yy_t - cy) / ry) ** 2
        mask = d < 1.0
        col = chip_pal[int(rng.integers(0, len(chip_pal)))]
        terra[mask] = col
        terra_r[mask] = 0.44
    diff[368:460] = terra
    arm[368:460] = np.stack((np.full((th, w), 0.90, np.float32), terra_r, np.zeros((th, w), np.float32)), -1)

    # Keep brass/terrazzo normals crisp and gentle, matte stucco softly pebbled.
    nor_h = fine[::2, ::2] * 0.42
    nor_h[184:230] *= 0.45
    nor[:] = clamp_nor_gl(height_to_normal(nor_h, 0.72), 0.80)

    # Rows 0..511 represent V=0..1; invert for top-down image storage (ARM at 256px for VRAM budget).
    diff_top = np.flipud(diff)
    arm_top = np.flipud(arm)[::2, ::2]
    nor_top = np.flipud(nor)
    diff_img = pack_jpeg_image("hotel_trim_diff", np.flipud(clamp_dielectric_srgb(diff_top)), "sRGB", 90)
    arm_img = pack_rgb_png("hotel_trim_arm", arm_top, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("hotel_trim_nor_gl", nor_top, "Non-Color", flip_y=False, verify=True)
    return make_arm_pbr_mat("mat_hotel_trim", diff_img, arm_img, nor_img, 0.36, zero_emission=True)


def build_hotel_windows_mat() -> bpy.types.Material:
    """Dark midnight reflective glazing with 4x4 procedural warm amber lit-room interiors."""
    h, w = 512, 512
    glass_dark = hex_rgb_srgb("#1d3c58")
    glass_deep = hex_rgb_srgb("#162c44")
    warm_hi = hex_rgb_srgb("#ffd8a0")
    warm_mid = hex_rgb_srgb("#f2b068")
    warm_lo = hex_rgb_srgb("#b8753e")
    blind_col = hex_rgb_srgb("#2e506e")

    diff = np.empty((h, w, 3), np.float32)
    emit = np.zeros((h, w, 3), np.float32)
    rough = np.full((h, w), 0.05, np.float32)
    metal = np.full((h, w), 0.22, np.float32)

    # 4x4 apartment room atlas: cool reflective midnight-blue diffuse in ALL cells for crisp daylight
    # (no murky brown-tan!), with warm tungsten amber room interiors strictly in the emissive map.
    rng = np.random.default_rng(77)
    lit_flags = [
        True, False, True, False,
        False, True, False, True,
        True, False, True, False,
        False, True, False, True,
    ]
    cw, ch = w // 4, h // 4
    yy_c, xx_c = np.mgrid[0:ch, 0:cw].astype(np.float32)
    ny, nx = yy_c / float(ch - 1), xx_c / float(cw - 1)

    for r in range(4):
        for c in range(4):
            idx = r * 4 + c
            y0, y1, x0, x1 = r * ch, (r + 1) * ch, c * cw, (c + 1) * cw
            is_lobby = idx == 15
            # Daytime glass base: cool midnight-blue vertical sky reflection gradient + faint blinds.
            sky_grad = np.clip(1.0 - ny * 0.72, 0.25, 1.0)[:, :, None]
            cell_diff = glass_deep[None, None, :] * (1.0 - sky_grad) + glass_dark[None, None, :] * sky_grad
            slats_d = ((np.sin(ny * 82.0) > 0.45) & (ny < 0.22)).astype(np.float32)[:, :, None]
            cell_diff = cell_diff * (1.0 - slats_d * 0.30) + blind_col[None, None, :] * (slats_d * 0.30)
            if lit_flags[idx]:
                gx = 0.35 + 0.30 * float(rng.random()) if not is_lobby else 0.50
                gy = 0.42 if not is_lobby else 0.48
                radial = np.exp(-((nx - gx) ** 2 * 4.5 + (ny - gy) ** 2 * 3.8))
                room = warm_lo[None, None, :] * (1.0 - radial[:, :, None]) + warm_mid[None, None, :] * radial[:, :, None]
                lamp = np.exp(-((nx - gx) ** 2 * 18.0 + (ny - (gy - 0.14)) ** 2 * 14.0))
                room = room * (1.0 - lamp[:, :, None] * 0.65) + warm_hi[None, None, :] * (lamp[:, :, None] * 0.85)
                if not is_lobby:
                    slats = ((np.sin(ny * 78.0) > 0.35) & (ny < 0.28)).astype(np.float32)
                    curtain = ((nx < 0.14) | (nx > 0.86)).astype(np.float32) * 0.45
                    dim = np.clip(1.0 - slats * 0.48 - curtain, 0.22, 1.0)
                    room *= dim[:, :, None]
                else:
                    room = np.clip(room * 1.15, 0.0, 1.0)
                cell_emit = np.clip(room * (1.08 if is_lobby else 0.94), 0.0, 1.0)
            else:
                cell_emit = np.zeros((ch, cw, 3), np.float32)

            # Soft recessed dark-blue perimeter edge (not harsh charcoal black!).
            edge = (nx < 0.035) | (nx > 0.965) | (ny < 0.035) | (ny > 0.965)
            cell_diff[edge] = hex_rgb_srgb("#223a50")
            cell_emit[edge] = 0.0
            diff[y0:y1, x0:x1] = cell_diff
            emit[y0:y1, x0:x1] = cell_emit

    arm = np.stack((np.full((h, w), 0.96, np.float32), rough, metal), -1)[::2, ::2]
    # Subtle flat-glass micro-grain (no wavy sine distortion) keeps normalTexture informative.
    win_h = tileable_fbm(256, 256, 24, 24, 2, 31) * 0.42
    nor = clamp_nor_gl(height_to_normal(win_h, 0.72), 0.88)

    diff_img = pack_jpeg_image("hotel_win_diff", np.flipud(np.clip(diff, 0.0, 1.0)), "sRGB", 92)
    emit_img = pack_rgb_png("hotel_win_emit", np.clip(emit, 0.0, 1.0), "sRGB", flip_y=False, verify=True)
    arm_img = pack_rgb_png("hotel_win_arm", arm, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("hotel_win_nor_gl", nor, "Non-Color", flip_y=False, verify=True)
    mat = make_arm_pbr_mat("mat_hotel_windows", diff_img, arm_img, nor_img, 0.04, specular=0.88)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    _wire_emission(mat, emit_img, 1.65)
    return mat


def build_hotel_sign_mat() -> bpy.types.Material:
    """256x512 crisp vertical 'HOTEL | PALMS' neon sign atlas (flip_y=False aligned across all maps)."""
    h, w = 512, 256
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    # Rounded vertical pill SDF centered inside the face plate (leaves clean dark outer margin for rim UV).
    rx, ry, rad = w * 0.5 - 26.0, h * 0.5 - 112.0, 96.0
    dx_b = np.maximum(np.abs(xx - w * 0.5) - rx, 0.0)
    dy_b = np.maximum(np.abs(yy - h * 0.5) - ry, 0.0)
    sdf = np.hypot(dx_b, dy_b) - rad

    grad = np.clip(1.0 - np.abs(xx / float(w - 1) - 0.5) * 0.25, 0.85, 1.0)[:, :, None]
    bg = hex_rgb_srgb("#182d36")[None, None, :] * grad
    emit = np.zeros((h, w, 3), np.float32)

    coral = hex_rgb_srgb("#ff7a6b")
    hot_coral = hex_rgb_srgb("#ff6e5e")
    aqua = hex_rgb_srgb("#4ae3dc")
    hot_aqua = hex_rgb_srgb("#5ff0e8")
    shadow = hex_rgb_srgb("#0b161b")
    core_white = hex_rgb_srgb("#fff7ef")

    def _mix_d(mask: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(mask, 0.0, 1.0)[:, :, None]
        bg[:] = bg * (1.0 - a) + col[None, None, :] * a

    def _mix_e(mask: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(mask, 0.0, 1.0)[:, :, None]
        emit[:] = np.maximum(emit, col[None, None, :] * a)

    # Dual Art Deco pill neon border tubes (outer coral, inner aqua) + center vertical divider rule.
    _mix_d((sdf + 2.0) * -0.5, hex_rgb_srgb("#1a323c"))
    outer_t = 1.0 - (np.abs(sdf + 10.0) - 4.4) / 1.4
    inner_t = 1.0 - (np.abs(sdf + 23.0) - 2.6) / 1.2
    _mix_d(outer_t, coral)
    _mix_e(outer_t, hot_coral)
    _mix_e(1.0 - (np.abs(sdf + 10.0) - 1.6) / 1.1, core_white * 0.90)
    _mix_d(inner_t, aqua)
    _mix_e(inner_t, hot_aqua)
    _mix_e(1.0 - (np.abs(sdf + 23.0) - 1.0) / 1.0, core_white * 0.72)

    div_d = np.maximum(np.abs(xx - w * 0.5) - 2.4, np.abs(yy - h * 0.5) - 196.0)
    div_m = np.clip(1.0 - div_d / 1.4, 0.0, 1.0)
    _mix_d(div_m, aqua * 0.92)
    _mix_e(div_m, hot_aqua * 0.75)

    # Bold two-column vertical glyphs with extra padding from rounded pill border tubes.
    d_hotel = _vertical_text_dist(h, w, "HOTEL", 82.0, 74.0, 56.0, 68.0, 76.0)
    d_palms = _vertical_text_dist(h, w, "PALMS", 174.0, 74.0, 56.0, 68.0, 76.0)

    _mix_d((11.5 - np.roll(np.roll(d_hotel, 4, 0), 3, 1)) / 1.8, shadow)
    _mix_d((9.5 - d_hotel) / 1.4, coral)
    _mix_d((11.5 - np.roll(np.roll(d_palms, 4, 0), 3, 1)) / 1.8, shadow)
    _mix_d((9.5 - d_palms) / 1.4, aqua)

    _mix_e((9.2 - d_hotel) / 1.3, hot_coral)
    _mix_e((3.2 - d_hotel) / 1.1, core_white * 0.95)
    _mix_e((9.2 - d_palms) / 1.3, hot_aqua)
    _mix_e((3.2 - d_palms) / 1.1, core_white * 0.95)

    # Keep outer rim/housing UV corner strictly flat dark-teal metal (zero emit bleed).
    bg[:14, :14] = hex_rgb_srgb("#223842")
    emit[:14, :14] = 0.0

    rough = np.where(emit.max(axis=2) > 0.12, 0.14, 0.34).astype(np.float32)
    metal = np.where(emit.max(axis=2) > 0.12, 0.0, 0.35).astype(np.float32)
    arm = np.stack((np.full((h, w), 0.94, np.float32), rough, metal), -1)
    # Raised neon-tube + brushed enamel normal relief (eliminates flat normalTexture qaWarning).
    tube_h = np.clip((10.0 - np.minimum(d_hotel, d_palms)) / 10.0, 0.0, 1.0)[::2, ::2]
    enamel_h = tileable_fbm(256, 128, 24, 12, 2, 67) * 0.25 + tube_h * 0.85
    nor = clamp_nor_gl(height_to_normal(enamel_h, 0.95), 0.84)

    diff_img = pack_jpeg_image("hotel_sign_diff", np.flipud(np.clip(bg, 0.0, 1.0)), "sRGB", 94)
    emit_img = pack_rgb_png("hotel_sign_emit", np.clip(emit, 0.0, 1.0), "sRGB", flip_y=False, verify=True)
    arm_img = pack_rgb_png("hotel_sign_arm", arm, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("hotel_sign_nor_gl", nor, "Non-Color", flip_y=False, verify=True)

    mat = make_arm_pbr_mat("mat_hotel_sign", diff_img, arm_img, nor_img, 0.08, ext="CLIP", double_sided=False)
    mat.use_backface_culling = True
    _wire_emission(mat, emit_img, 1.85, ext="CLIP")
    return mat
