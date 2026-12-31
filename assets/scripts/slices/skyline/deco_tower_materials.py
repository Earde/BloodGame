"""ARM-occluded PBR materials and randomized window emissive atlas for deco_tower.glb."""

from __future__ import annotations

import os
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import SOURCES_DIR
from lib.pbr_materials import ensure_node_tree, wire_gltf_occlusion
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")


def _pack_jpeg_topdown(
    name: str,
    rgb: np.ndarray,
    colorspace: str = "sRGB",
    quality: int = 86,
) -> bpy.types.Image:
    """Pack a JPEG whose row 0 is the top edge (matches flip_y=False PNG & glTF UV)."""
    return pack_jpeg_image(name, np.flipud(rgb), colorspace=colorspace, quality=quality)


def _wire_emissive_map(
    mat: bpy.types.Material,
    img: bpy.types.Image,
    strength: float,
    ext: str = "REPEAT",
) -> None:
    nt = ensure_node_tree(mat)
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tc = next((n for n in nt.nodes if n.type == "TEX_COORD"), None)
    if tc is None:
        tc = nt.nodes.new("ShaderNodeTexCoord")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = ext
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


def build_tower_walls_mat() -> bpy.types.Material:
    """Two-band 512px stucco atlas: V=[0,0.5] warm cream, V=[0.5,1] seafoam mint."""
    sd = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 512)
    sa = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 512)
    sn = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)
    sl = 0.2126 * sd[:, :, 0] + 0.7152 * sd[:, :, 1] + 0.0722 * sd[:, :, 2]
    rel = np.clip((sl - float(sl.mean())) * 0.65, -0.055, 0.050)[:, :, None]
    wea = tileable_fbm(512, 512, 6, 12, 3, 71)[:, :, None]

    diff = np.empty((512, 512, 3), np.float32)
    arm = np.empty((512, 512, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)

    # Bottom rows in numpy (V=[0,0.5] in top-down UV): warm cream #dfd4be
    cream = hex_rgb_srgb("#dfd4be")[None, None, :]
    diff[256:] = cream + rel[256:] * 0.80 + wea[256:] * 0.032
    ao_c = np.clip(0.89 + sa[256:, :, 0] * 0.11, 0.88, 1.0)
    rg_c = np.clip(0.86 + (sa[256:, :, 1] - float(sa[:, :, 1].mean())) * 0.16, 0.82, 0.91)
    arm[256:] = np.stack((ao_c, rg_c, np.zeros((256, 512), np.float32)), axis=-1)
    nor[128:] = clamp_nor_gl(sn[128:], 0.70)

    # Top rows in numpy (V=[0.5,1] in top-down UV): sunlit seafoam mint #8ec4b8
    mint = hex_rgb_srgb("#8ec4b8")[None, None, :]
    diff[:256] = mint + rel[:256] * 0.75 + wea[:256] * 0.030
    ao_m = np.clip(0.89 + sa[:256, :, 0] * 0.11, 0.88, 1.0)
    rg_m = np.clip(0.84 + (sa[:256, :, 1] - float(sa[:, :, 1].mean())) * 0.16, 0.80, 0.89)
    arm[:256] = np.stack((ao_m, rg_m, np.zeros((256, 512), np.float32)), axis=-1)
    nor[:128] = clamp_nor_gl(sn[:128], 0.70)

    diff_img = _pack_jpeg_topdown("tower_walls_diff", clamp_dielectric_srgb(diff), "sRGB", 86)
    arm_img = pack_rgb_png("tower_walls_arm", arm[::2, ::2], "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("tower_walls_nor_gl", nor, "Non-Color", flip_y=False, verify=True)
    return make_arm_pbr_mat("mat_tower_walls", diff_img, arm_img, nor_img, 0.65, zero_emission=True)


def build_tower_trim_mat() -> bpy.types.Material:
    """Four-band 512x256 trim atlas (top-down V bands of 0.25):
    V=[0.75,1.00] coral #dfa090 | V=[0.50,0.75] mint ceramic #69a698
    V=[0.25,0.50] brushed brass #c8a664 | V=[0.00,0.25] terrazzo #b8b2a6
    """
    h, w = 256, 512
    diff = np.empty((h, w, 3), np.float32)
    arm = np.empty((h, w, 3), np.float32)
    ht = np.zeros((h, w), np.float32)

    fbm_a = tileable_fbm(h, w, 8, 16, 3, 103)
    brush = tileable_fbm(64, w, 2, 48, 2, 197)

    # Row 0..64 -> V=[0.75, 1.00]: coral #dfa090
    diff[0:64] = hex_rgb_srgb("#dfa090")[None, None, :] + fbm_a[0:64, :, None] * 0.055
    arm[0:64] = np.stack((
        np.clip(0.92 + fbm_a[0:64] * 0.06, 0.88, 0.99),
        np.clip(0.80 + fbm_a[0:64] * 0.08, 0.76, 0.86),
        np.zeros((64, w), np.float32),
    ), axis=-1)
    ht[0:64] = fbm_a[0:64] * 0.45

    # Row 64..128 -> V=[0.50, 0.75]: satin glazed Deco mint ceramic #69a698
    diff[64:128] = hex_rgb_srgb("#69a698")[None, None, :] + fbm_a[64:128, :, None] * 0.045
    arm[64:128] = np.stack((
        np.clip(0.93 + fbm_a[64:128] * 0.05, 0.88, 0.99),
        np.clip(0.44 + fbm_a[64:128] * 0.08, 0.39, 0.50),
        np.full((64, w), 0.08, np.float32),
    ), axis=-1)
    ht[64:128] = fbm_a[64:128] * 0.32

    # Row 128..192 -> V=[0.25, 0.50]: brushed brass #c8a664 (metal=0.90, r=0.22..0.29)
    diff[128:192] = hex_rgb_srgb("#c8a664")[None, None, :] + brush[:, :, None] * 0.075
    arm[128:192] = np.stack((
        np.clip(0.94 + brush * 0.04, 0.89, 1.0),
        np.clip(0.24 + brush * 0.06, 0.20, 0.30),
        np.full((64, w), 0.90, np.float32),
    ), axis=-1)
    ht[128:192] = brush * 0.55

    # Row 192..256 -> V=[0.00, 0.25]: speckled coastal terrazzo #b8b2a6
    tz_base = np.broadcast_to(hex_rgb_srgb("#b8b2a6")[None, None, :], (64, w, 3)).copy()
    tz_base += fbm_a[192:256, :, None] * 0.045
    rng = np.random.default_rng(311)
    chip_colors = (
        hex_rgb_srgb("#e2dacb"),
        hex_rgb_srgb("#8c8880"),
        hex_rgb_srgb("#cfa698"),
        hex_rgb_srgb("#84a39c"),
    )
    for _ in range(900):
        cy = int(rng.integers(0, 62))
        cx = int(rng.integers(0, w - 3))
        ry = int(rng.integers(1, 3))
        rx = int(rng.integers(1, 4))
        col = chip_colors[int(rng.integers(0, len(chip_colors)))]
        tz_base[cy : cy + ry, cx : cx + rx] = col
    diff[192:256] = tz_base
    arm[192:256] = np.stack((
        np.clip(0.91 + fbm_a[192:256] * 0.07, 0.88, 0.99),
        np.clip(0.56 + fbm_a[192:256] * 0.10, 0.48, 0.64),
        np.zeros((64, w), np.float32),
    ), axis=-1)
    ht[192:256] = fbm_a[192:256] * 0.40

    nor = clamp_nor_gl(height_to_normal(ht, strength=1.15), 0.76)
    diff_img = _pack_jpeg_topdown("tower_trim_diff", clamp_dielectric_srgb(diff), "sRGB", 86)
    arm_img = pack_rgb_png("tower_trim_arm", arm[:, ::2], "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("tower_trim_nor_gl", nor[:, ::2], "Non-Color", flip_y=False, verify=True)
    return make_arm_pbr_mat("mat_tower_trim", diff_img, arm_img, nor_img, 0.55, zero_emission=True)


def build_tower_windows_mat() -> bpy.types.Material:
    """Cool reflective midnight-blue glass (#162e46/#1f3e5a) with teal-aluminum mullions (#647c84)."""
    size = 512
    cols, rows = 8, 6
    cw, rh = size // cols, size // rows
    glass_lo = hex_rgb_srgb("#162e46")
    glass_hi = hex_rgb_srgb("#1f3e5a")
    frame_col = hex_rgb_srgb("#647c84")
    # Neutral warm-white mask so night emissiveColor (#ffd194) is not double-multiplied.
    warm_mask = np.array([1.0, 0.95, 0.86], dtype=np.float32)
    cool_mask = np.array([0.84, 0.94, 1.0], dtype=np.float32)
    curtain_col = hex_rgb_srgb("#2a4864")

    diff = np.broadcast_to(glass_lo[None, None, :], (size, size, 3)).copy()
    emis = np.zeros((size, size, 3), np.float32)
    ao = np.full((size, size), 0.96, np.float32)
    rough = np.full((size, size), 0.06, np.float32)
    metal = np.full((size, size), 0.25, np.float32)
    ht = np.zeros((size, size), np.float32)

    fbm = tileable_fbm(size, size, 8, 8, 2, 509)
    diff += fbm[:, :, None] * 0.018
    rng = np.random.default_rng(2025)

    for r in range(rows):
        y0 = r * rh
        y1 = size if r == rows - 1 else (r + 1) * rh
        ph = y1 - y0
        for c in range(cols):
            x0 = c * cw
            x1 = size if c == cols - 1 else (c + 1) * cw
            pw = x1 - x0
            # Outer slim warm satin teal-aluminum frame border (softens cel-like outlines)
            bw = 4
            diff[y0 : y0 + bw, x0:x1] = frame_col
            diff[y1 - bw : y1, x0:x1] = frame_col
            diff[y0:y1, x0 : x0 + bw] = frame_col
            diff[y0:y1, x1 - bw : x1] = frame_col
            ao[y0 : y0 + bw + 2, x0:x1] = 0.88
            ao[y1 - bw - 2 : y1, x0:x1] = 0.88
            ao[y0:y1, x0 : x0 + bw + 2] = 0.88
            ao[y0:y1, x1 - bw - 2 : x1] = 0.88
            rough[y0 : y0 + bw, x0:x1] = 0.34
            rough[y1 - bw : y1, x0:x1] = 0.34
            rough[y0:y1, x0 : x0 + bw] = 0.34
            rough[y0:y1, x1 - bw : x1] = 0.34
            metal[y0 : y0 + bw, x0:x1] = 0.62
            metal[y1 - bw : y1, x0:x1] = 0.62
            metal[y0:y1, x0 : x0 + bw] = 0.62
            metal[y0:y1, x1 - bw : x1] = 0.62
            ht[y0 : y0 + bw, x0:x1] = 0.45
            ht[y1 - bw : y1, x0:x1] = 0.45
            ht[y0:y1, x0 : x0 + bw] = 0.45
            ht[y0:y1, x1 - bw : x1] = 0.45

            # Subtle center mullion bar
            mx = x0 + pw // 2
            diff[y0:y1, mx - 1 : mx + 2] = frame_col
            rough[y0:y1, mx - 1 : mx + 2] = 0.32
            metal[y0:y1, mx - 1 : mx + 2] = 0.62
            ht[y0:y1, mx - 1 : mx + 2] = 0.35

            # Cool reflective midnight-blue glass vertical sky gradient (#1f3e5a top -> #162e46 bottom)
            iy0, iy1 = y0 + bw, y1 - bw
            ix0, ix1 = x0 + bw, x1 - bw
            ih, iw = iy1 - iy0, ix1 - ix0
            t_v = np.linspace(1.0, 0.0, ih, dtype=np.float32)[:, None, None]
            diff[iy0:iy1, ix0:ix1] = glass_lo[None, None, :] * (1.0 - t_v) + glass_hi[None, None, :] * t_v

            # Randomized warm amber apartment window emissive (flip_y=False oriented)
            roll = float(rng.random())
            if roll < 0.50:
                lit_amp = float(rng.uniform(0.68, 1.00))
                # Soft warm interior vertical glow + ceiling falloff
                vg = np.linspace(0.76, 1.05, ih, dtype=np.float32)[:, None]
                hg = 0.84 + 0.16 * np.sin(np.linspace(0.0, np.pi, iw, dtype=np.float32))[None, :]
                mask = vg * hg * lit_amp
                tint = warm_mask if float(rng.random()) < 0.86 else cool_mask
                # Optional horizontal venetian blind / drape bands
                if float(rng.random()) < 0.48:
                    blind_h = int(ih * float(rng.uniform(0.24, 0.46)))
                    blinds = 0.34 + 0.20 * np.sin(np.arange(blind_h, dtype=np.float32) * 1.15)[:, None]
                    mask[:blind_h, :] *= blinds
                    diff[iy0 : iy0 + blind_h, ix0:ix1] = diff[iy0 : iy0 + blind_h, ix0:ix1] * 0.62 + curtain_col * 0.38
                emis[iy0:iy1, ix0:ix1] = np.clip(tint[None, None, :] * mask[:, :, None], 0.0, 1.0)
                emis[y0:y1, mx - 1 : mx + 2] = 0.0
            elif roll < 0.66:
                dim_amp = float(rng.uniform(0.24, 0.40))
                emis[iy0:iy1, ix0:ix1] = warm_mask[None, None, :] * dim_amp
                emis[y0:y1, mx - 1 : mx + 2] = 0.0

    # Cool reflective midnight-blue glass + satin teal-aluminum mullions (#647c84)
    diff = np.clip(diff, 0.06, 0.56).astype(np.float32)
    arm = np.stack((ao, rough, metal), axis=-1)
    nor = clamp_nor_gl(height_to_normal(ht, strength=1.6), 0.76)

    diff_img = _pack_jpeg_topdown("tower_win_diff", diff, "sRGB", 88)
    arm_img = pack_rgb_png("tower_win_arm", arm[::2, ::2], "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("tower_win_nor_gl", nor[::2, ::2], "Non-Color", flip_y=False, verify=True)
    emis_img = _pack_jpeg_topdown("tower_win_emis", emis, "sRGB", 86)

    mat = make_arm_pbr_mat(
        "mat_tower_windows",
        diff_img,
        arm_img,
        nor_img,
        0.50,
        specular=0.78,
        zero_emission=False,
    )
    nt = ensure_node_tree(mat)
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    # Low daytime emission keeps glass dark in sun while forcing glTF emissiveTexture export.
    _wire_emissive_map(mat, emis_img, strength=0.05)
    return mat


def build_tower_crown_glow_mat() -> bpy.types.Material:
    """Aqua/cyan Art Deco neon crown & lantern band (#4ae3dc) with ARM occlusion."""
    s = 128
    yy = np.linspace(-1.0, 1.0, s, dtype=np.float32)[:, None]
    core = np.clip(1.0 - np.abs(yy) * 0.38, 0.62, 1.0)
    fbm = tileable_fbm(s, s, 4, 8, 2, 701)
    aqua = hex_rgb_srgb("#4ae3dc")[None, None, :]
    # Neutral bright emissive mask so nightColor (#4ae3dc * 3.2) stays crisp vivid neon.
    diff = np.clip(aqua * (0.76 + 0.24 * core[:, :, None]) + fbm[:, :, None] * 0.04, 0.16, 0.90)
    emis = np.clip(np.repeat(core[:, :, None], 3, axis=2) * np.array([0.92, 1.0, 0.99], dtype=np.float32)[None, None, :], 0.0, 1.0)
    arm = np.stack((
        np.full((s, s), 0.95, np.float32),
        np.clip(0.16 + np.abs(yy) * 0.08 + np.zeros((s, s), np.float32), 0.12, 0.26),
        np.zeros((s, s), np.float32),
    ), axis=-1)
    nor = clamp_nor_gl(height_to_normal(np.broadcast_to(core, (s, s)) + fbm * 0.08, strength=0.9), 0.80)

    diff_img = _pack_jpeg_topdown("tower_crown_diff", diff, "sRGB", 86)
    arm_img = pack_rgb_png("tower_crown_arm", arm, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("tower_crown_nor_gl", nor, "Non-Color", flip_y=False, verify=True)
    emis_img = _pack_jpeg_topdown("tower_crown_emis", emis, "sRGB", 84)

    mat = make_arm_pbr_mat(
        "mat_tower_crown_glow",
        diff_img,
        arm_img,
        nor_img,
        0.35,
        specular=0.65,
        zero_emission=False,
    )
    nt = ensure_node_tree(mat)
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.8
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    # Keep daytime clean pale aqua glass (night turntable boosts emissiveIntensity to 3.2).
    _wire_emissive_map(mat, emis_img, strength=0.12)
    wire_gltf_occlusion(nt, next(n for n in nt.nodes if n.type == "SEPARATE_COLOR").outputs["Red"])
    return mat
