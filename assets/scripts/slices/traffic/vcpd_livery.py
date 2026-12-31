"""Procedural PBR atlases, SDF police livery, and materials for vcpd_cruiser.glb."""

from __future__ import annotations

import math
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.pbr_materials import make_emissive_mat, make_tinted_glass_mat
from lib.texture_utils import height_to_normal, hex_rgb_srgb, tileable_fbm

# UV rectangles in standard UV space (u: 0=left..1=right, v: 0=bottom..1=top).
# Canvas is built top-down (row 0 = top -> v=1.0) and flipped once via np.flipud before pack_jpeg_image.
BODY_UV: dict[str, tuple[float, float, float, float]] = {
    "black": (0.04, 0.04, 0.44, 0.16),
    "white": (0.54, 0.04, 0.94, 0.16),
    "stripe_band": (0.04, 0.22, 0.96, 0.34),
    "door_panel": (0.04, 0.40, 0.96, 0.68),
    "fender_06": (0.04, 0.74, 0.46, 0.95),
    "roof_06": (0.54, 0.74, 0.96, 0.95),
}

DETAIL_UV: dict[str, tuple[float, float, float, float]] = {
    "tire": (0.04, 0.04, 0.46, 0.22),
    "steel_dark": (0.54, 0.04, 0.96, 0.22),
    "chrome": (0.04, 0.27, 0.46, 0.44),
    "grille": (0.54, 0.27, 0.96, 0.44),
    "interior": (0.04, 0.49, 0.46, 0.64),
    "plate": (0.54, 0.49, 0.96, 0.64),
    "headlight": (0.04, 0.72, 0.26, 0.94),
    "amber": (0.31, 0.72, 0.50, 0.94),
    "taillight": (0.55, 0.72, 0.76, 0.94),
    "takedown": (0.81, 0.72, 0.96, 0.94),
}

# Crisp geometric vector glyphs in [0..1] x [0..1] box (y=0 top, y=1 bottom).
_GLYPHS: dict[str, list[tuple[float, float, float, float]]] = {
    "V": [(0.08, 0.04, 0.50, 0.96), (0.92, 0.04, 0.50, 0.96)],
    "C": [
        (0.88, 0.20, 0.68, 0.04), (0.68, 0.04, 0.30, 0.04), (0.30, 0.04, 0.12, 0.22),
        (0.12, 0.22, 0.12, 0.78), (0.12, 0.78, 0.30, 0.96), (0.30, 0.96, 0.68, 0.96),
        (0.68, 0.96, 0.88, 0.80),
    ],
    "P": [
        (0.14, 0.04, 0.14, 0.96), (0.14, 0.04, 0.66, 0.04), (0.66, 0.04, 0.88, 0.18),
        (0.88, 0.18, 0.88, 0.40), (0.88, 0.40, 0.66, 0.54), (0.66, 0.54, 0.14, 0.54),
    ],
    "D": [
        (0.14, 0.04, 0.14, 0.96), (0.14, 0.04, 0.58, 0.04), (0.58, 0.04, 0.86, 0.22),
        (0.86, 0.22, 0.86, 0.78), (0.86, 0.78, 0.58, 0.96), (0.58, 0.96, 0.14, 0.96),
    ],
    "0": [
        (0.30, 0.04, 0.70, 0.04), (0.70, 0.04, 0.88, 0.22), (0.88, 0.22, 0.88, 0.78),
        (0.88, 0.78, 0.70, 0.96), (0.70, 0.96, 0.30, 0.96), (0.30, 0.96, 0.12, 0.78),
        (0.12, 0.78, 0.12, 0.22), (0.12, 0.22, 0.30, 0.04),
    ],
    "6": [
        (0.80, 0.14, 0.64, 0.04), (0.64, 0.04, 0.32, 0.04), (0.32, 0.04, 0.14, 0.24),
        (0.14, 0.24, 0.14, 0.78), (0.14, 0.78, 0.32, 0.96), (0.32, 0.96, 0.70, 0.96),
        (0.70, 0.96, 0.88, 0.78), (0.88, 0.78, 0.88, 0.58), (0.88, 0.58, 0.70, 0.44),
        (0.70, 0.44, 0.30, 0.44), (0.30, 0.44, 0.14, 0.56),
    ],
}


def _uv_to_px_rows(uv_rect: tuple[float, float, float, float], h: int, w: int) -> tuple[int, int, int, int]:
    """Convert UV (u0, v0, u1, v1) to top-down pixel box (r0, r1, c0, c1)."""
    u0, v0, u1, v1 = uv_rect
    return (
        int(round((1.0 - v1) * h)),
        int(round((1.0 - v0) * h)),
        int(round(u0 * w)),
        int(round(u1 * w)),
    )


def _text_sdf(
    h: int, w: int, text: str, cx: float, cy: float, ch: float, cw: float, gap: float
) -> np.ndarray:
    """Compute exact Euclidean distance field to bold upright glyphs centered at (cx, cy)."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    total_w = len(text) * cw + max(0, len(text) - 1) * gap
    x0 = cx - total_w * 0.5
    y0 = cy - ch * 0.5
    dist = np.full((h, w), 1e9, np.float32)
    for i, ch_sym in enumerate(text):
        gx = x0 + i * (cw + gap)
        for ax, ay, bx, by in _GLYPHS.get(ch_sym, ()):
            px0, py0 = gx + ax * cw, y0 + ay * ch
            dx, dy = (bx - ax) * cw, (by - ay) * ch
            denom = max(1e-6, dx * dx + dy * dy)
            t = np.clip(((xx - px0) * dx + (yy - py0) * dy) / denom, 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (px0 + t * dx), yy - (py0 + t * dy)))
    return dist


def _blend_mask(canvas: np.ndarray, mask: np.ndarray, color: np.ndarray) -> None:
    a = np.clip(mask, 0.0, 1.0)[:, :, None]
    canvas[:] = canvas * (1.0 - a) + color[None, None, :] * a


def _draw_outlined_text(
    canvas: np.ndarray,
    text: str,
    fill: np.ndarray,
    outline: np.ndarray,
    shadow: np.ndarray,
    *,
    fill_r: float,
    outline_r: float,
    ch_frac: float = 0.62,
    cw_ratio: float = 0.72,
    gap_frac: float = 0.16,
    cx_frac: float = 0.50,
    cy_frac: float = 0.50,
) -> np.ndarray:
    """Stamp crisp SDF text with drop-shadow and outline onto a sub-panel canvas."""
    ph, pw, _ = canvas.shape
    ch = ph * ch_frac
    cw = ch * cw_ratio
    gap = cw * gap_frac
    d = _text_sdf(ph, pw, text, pw * cx_frac, ph * cy_frac, ch, cw, gap)
    ds = np.roll(np.roll(d, 2, axis=0), 2, axis=1)
    _blend_mask(canvas, (outline_r + 1.6 - ds) / 1.4, shadow)
    _blend_mask(canvas, (outline_r - d) / 1.15, outline)
    _blend_mask(canvas, (fill_r - d) / 1.05, fill)
    return d


def _draw_stripes(panel: np.ndarray, teal: np.ndarray, gold: np.ndarray) -> None:
    """Paint classic Vice Coast horizontal teal + gold twin interceptor pinstripes."""
    ph = panel.shape[0]
    for frac, thick, col in ((0.11, 0.055, teal), (0.19, 0.032, gold), (0.87, 0.042, teal)):
        y0 = max(0, int(round((frac - thick * 0.5) * ph)))
        y1 = min(ph, max(y0 + 1, int(round((frac + thick * 0.5) * ph))))
        panel[y0:y1, :] = col


def _set_band(
    diff: np.ndarray,
    ao: np.ndarray,
    rough: np.ndarray,
    metal: np.ndarray,
    rect: tuple[float, float, float, float],
    color: np.ndarray,
    r_val: float,
    m_val: float,
    ao_val: float = 0.96,
    pad: int = 8,
) -> tuple[int, int, int, int]:
    h, w, _ = diff.shape
    r0, r1, c0, c1 = _uv_to_px_rows(rect, h, w)
    pr0, pr1 = max(0, r0 - pad), min(h, r1 + pad)
    pc0, pc1 = max(0, c0 - pad), min(w, c1 + pad)
    diff[pr0:pr1, pc0:pc1] = color[None, None, :]
    ao[pr0:pr1, pc0:pc1] = ao_val
    rough[pr0:pr1, pc0:pc1] = r_val
    metal[pr0:pr1, pc0:pc1] = m_val
    return r0, r1, c0, c1


def _downsample2x(arr: np.ndarray) -> np.ndarray:
    return 0.25 * (arr[0::2, 0::2] + arr[1::2, 0::2] + arr[0::2, 1::2] + arr[1::2, 1::2])


def _wire_emission_img(mat: bpy.types.Material, img: bpy.types.Image, strength: float) -> None:
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tc = next(n for n in nt.nodes if n.type == "TEX_COORD")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "CLIP"
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


def build_vcpd_body_material() -> bpy.types.Material:
    """512px clearcoat black-and-white patrol livery + crisp SDF 'VCPD' / '06' decals."""
    sz = 512
    # Crisp white door/roof vs deep neutral charcoal-black (#2a2e34, luma ~45.6 >= 42).
    black = hex_rgb_srgb("#2a2e34")
    white = hex_rgb_srgb("#e6e5de")  # max 230 <= 230
    teal = hex_rgb_srgb("#188f88")   # rich saturated Vice Coast teal for strong sunlight pop
    gold = hex_rgb_srgb("#cfa03c")   # warm crisp gold accent border
    shadow = hex_rgb_srgb("#242830")

    peel = tileable_fbm(sz, sz, 16, 16, 2, 43) * 0.012
    diff = np.broadcast_to(black, (sz, sz, 3)).copy()
    ao = np.full((sz, sz), 0.96, np.float32)
    rough = np.clip(0.20 + peel * 1.4, 0.16, 0.25)
    metal = np.full((sz, sz), 0.06, np.float32)
    relief = peel * 0.6

    # Solid black & white paint bands (padded to prevent JPEG bleed across regions).
    _set_band(diff, ao, rough, metal, BODY_UV["black"], black, 0.20, 0.06)
    _set_band(diff, ao, rough, metal, BODY_UV["white"], white, 0.21, 0.03)

    # Matching black side strip with teal/gold pinstripe continuation for fenders & rear quarters.
    sr0, sr1, sc0, sc1 = _set_band(diff, ao, rough, metal, BODY_UV["stripe_band"], black, 0.20, 0.06)
    _draw_stripes(diff[sr0:sr1, sc0:sc1], teal, gold)

    # White door panel with Vice Coast twin stripes + bold upright 'VCPD' SDF lettering.
    dr0, dr1, dc0, dc1 = _set_band(diff, ao, rough, metal, BODY_UV["door_panel"], white, 0.21, 0.04)
    door_c = diff[dr0:dr1, dc0:dc1].copy()
    _draw_stripes(door_c, teal, gold)
    # Bold upright 'VCPD' SDF lettering with rich teal fill, thin crisp gold stroke & drop-shadow.
    d_vcpd = _draw_outlined_text(
        door_c, "VCPD", teal, gold, shadow,
        fill_r=5.6, outline_r=7.8, ch_frac=0.58, cw_ratio=0.76, gap_frac=0.20, cx_frac=0.50, cy_frac=0.52,
    )
    diff[dr0:dr1, dc0:dc1] = door_c
    # Slight raised decal edge in normal/roughness for realism under sunlight.
    decal_m = np.clip((8.0 - d_vcpd) / 3.0, 0.0, 1.0)
    relief[dr0:dr1, dc0:dc1] += decal_m * 0.08
    rough[dr0:dr1, dc0:dc1] = rough[dr0:dr1, dc0:dc1] * (1.0 - decal_m) + 0.16 * decal_m

    # Charcoal-black front fender panel with bold crisp white/gold '06'.
    fr0, fr1, fc0, fc1 = _set_band(diff, ao, rough, metal, BODY_UV["fender_06"], black, 0.20, 0.06)
    fend_c = diff[fr0:fr1, fc0:fc1].copy()
    d_f06 = _draw_outlined_text(
        fend_c, "06", white, gold, shadow,
        fill_r=5.0, outline_r=7.4, ch_frac=0.68, cw_ratio=0.74, gap_frac=0.18, cx_frac=0.50, cy_frac=0.50,
    )
    diff[fr0:fr1, fc0:fc1] = fend_c
    relief[fr0:fr1, fc0:fc1] += np.clip((7.0 - d_f06) / 3.0, 0.0, 1.0) * 0.06

    # Police white roof deck with bold charcoal-black/gold '06'.
    rr0, rr1, rc0, rc1 = _set_band(diff, ao, rough, metal, BODY_UV["roof_06"], white, 0.21, 0.04)
    roof_c = diff[rr0:rr1, rc0:rc1].copy()
    d_r06 = _draw_outlined_text(
        roof_c, "06", black, teal, white,
        fill_r=5.6, outline_r=7.4, ch_frac=0.70, cw_ratio=0.78, gap_frac=0.18, cx_frac=0.50, cy_frac=0.50,
    )
    diff[rr0:rr1, rc0:rc1] = roof_c
    relief[rr0:rr1, rc0:rc1] += np.clip((7.0 - d_r06) / 3.0, 0.0, 1.0) * 0.06

    diff_s = clamp_dielectric_srgb(diff + peel[:, :, None] * 0.5)
    arm_256 = np.stack((_downsample2x(ao), _downsample2x(rough), _downsample2x(metal)), axis=-1)
    nor_256 = clamp_nor_gl(height_to_normal(_downsample2x(relief), strength=1.4), min_z=0.80)

    diff_img = pack_jpeg_image("vcpd_body_diff", np.flipud(diff_s), "sRGB", quality=92)
    arm_img = pack_jpeg_image("vcpd_body_arm", np.flipud(np.clip(arm_256, 0.0, 1.0)), "Non-Color", quality=90)
    nor_img = pack_jpeg_image("vcpd_body_nor_gl", np.flipud(nor_256), "Non-Color", quality=90)

    mat = make_arm_pbr_mat("mat_vcpd_body", diff_img, arm_img, nor_img, 0.28, ext="CLIP", zero_emission=True)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.06
    return mat


def build_vcpd_details_material() -> bpy.types.Material:
    """512px packed JPEG details atlas (tire, steel, chrome, grille, plate, lights) + 256px emissive."""
    sz = 512
    # Cool-biased matte vulcanized tire rubber (#202736, luma ~38.4) cancels sunset amber to crisp neutral black.
    tire_col = hex_rgb_srgb("#202736")
    steel_col = hex_rgb_srgb("#30353e")
    chrome_col = hex_rgb_srgb("#d2d7de")
    int_col = hex_rgb_srgb("#2c323c")
    white = hex_rgb_srgb("#e6e5de")
    teal = hex_rgb_srgb("#188f88")
    gold = hex_rgb_srgb("#cfa03c")
    black = hex_rgb_srgb("#2a2e34")

    grain = tileable_fbm(sz, sz, 18, 18, 2, 71) * 0.025
    diff = np.broadcast_to(steel_col, (sz, sz, 3)).copy()
    ao = np.full((sz, sz), 0.94, np.float32)
    rough = np.full((sz, sz), 0.38, np.float32)
    metal = np.full((sz, sz), 0.72, np.float32)
    emit = np.zeros((sz, sz, 3), np.float32)
    relief = np.zeros((sz, sz), np.float32)

    # Tire rubber with ribbed tread grooves (high matte 0.88 for deep black vulcanized rubber).
    tr0, tr1, tc0, tc1 = _set_band(diff, ao, rough, metal, DETAIL_UV["tire"], tire_col, 0.88, 0.0, 0.86)
    ty = np.linspace(0.0, math.tau * 10.0, tr1 - tr0, dtype=np.float32)[:, None]
    tx = np.linspace(0.0, math.tau * 18.0, tc1 - tc0, dtype=np.float32)[None, :]
    tread = 0.5 * (np.sin(ty) > 0.35).astype(np.float32) + 0.5 * (np.sin(tx) > 0.55).astype(np.float32)
    relief[tr0:tr1, tc0:tc1] = -tread * 0.28
    ao[tr0:tr1, tc0:tc1] = np.clip(0.92 - tread * 0.24, 0.68, 0.96)
    diff[tr0:tr1, tc0:tc1] += grain[tr0:tr1, tc0:tc1, None] * 0.5

    # Pushbar & steel interceptor wheels.
    _set_band(diff, ao, rough, metal, DETAIL_UV["steel_dark"], steel_col, 0.38, 0.80, 0.92)
    # Mirror-chrome bumpers, dog-dish hubcaps, trim & spotlight housing.
    _set_band(diff, ao, rough, metal, DETAIL_UV["chrome"], chrome_col, 0.14, 0.96, 0.98)
    # Interior vinyl bench/dash.
    _set_band(diff, ao, rough, metal, DETAIL_UV["interior"], int_col, 0.74, 0.0, 0.86)

    # Recessed egg-crate front grille with chrome ribs over dark radiator cavity.
    gr0, gr1, gc0, gc1 = _set_band(diff, ao, rough, metal, DETAIL_UV["grille"], black, 0.68, 0.20, 0.55)
    gh, gw = gr1 - gr0, gc1 - gc0
    gy, gx = np.mgrid[0:gh, 0:gw].astype(np.float32)
    v_bar = (np.abs(((gx / gw) * 8.0) % 1.0 - 0.5) < 0.10).astype(np.float32)
    h_bar = (np.abs(((gy / gh) * 4.0) % 1.0 - 0.5) < 0.11).astype(np.float32)
    bars = np.maximum(v_bar, h_bar)
    _blend_mask(diff[gr0:gr1, gc0:gc1], bars, chrome_col * 0.88)
    metal[gr0:gr1, gc0:gc1] = 0.20 + bars * 0.72
    rough[gr0:gr1, gc0:gc1] = 0.72 - bars * 0.48
    ao[gr0:gr1, gc0:gc1] = 0.50 + bars * 0.46
    relief[gr0:gr1, gc0:gc1] = bars * 0.35

    # License plate ("VCPD" on crisp white/teal/gold plate).
    pr0, pr1, pc0, pc1 = _set_band(diff, ao, rough, metal, DETAIL_UV["plate"], white, 0.34, 0.12, 0.96)
    pl_c = diff[pr0:pr1, pc0:pc1].copy()
    pl_c[:8, :] = teal
    pl_c[-7:, :] = gold
    _draw_outlined_text(
        pl_c, "VCPD", black, teal, white,
        fill_r=3.2, outline_r=3.8, ch_frac=0.56, cw_ratio=0.72, gap_frac=0.16, cx_frac=0.50, cy_frac=0.52,
    )
    diff[pr0:pr1, pc0:pc1] = pl_c

    # Emissive lens patches (warm halogen headlight, amber corner marker, crimson taillight, takedown white).
    lens_defs = (
        ("headlight", "#fff2d0", "#ffe4ad", 0.92),
        ("amber", "#f29820", "#ff9e1c", 0.88),
        ("taillight", "#c82224", "#ff161a", 0.90),
        ("takedown", "#f4f6fa", "#eef4ff", 0.88),
    )
    for key, base_hex, emit_hex, str_k in lens_defs:
        lr0, lr1, lc0, lc1 = _set_band(diff, ao, rough, metal, DETAIL_UV[key], hex_rgb_srgb(base_hex), 0.12, 0.05, 0.98)
        lh, lw = lr1 - lr0, lc1 - lc0
        ly, lx = np.mgrid[0:lh, 0:lw].astype(np.float32)
        flute = 0.82 + 0.18 * np.cos((lx / max(1.0, lw)) * math.tau * 8.0)
        vign = np.clip(1.0 - 0.35 * ((ly / max(1.0, lh) - 0.5) * 2.0) ** 2, 0.65, 1.0)
        emit[lr0:lr1, lc0:lc1] = hex_rgb_srgb(emit_hex)[None, None, :] * (flute * vign * str_k)[:, :, None]
        relief[lr0:lr1, lc0:lc1] = flute * 0.12

    # Clamp non-metal dielectrics safely while leaving chrome & emissives vivid.
    is_emit = emit.max(axis=2) > 0.05
    is_dielectric = (metal < 0.35) & (~is_emit)
    clamped = clamp_dielectric_srgb(diff)
    diff = np.where(is_dielectric[:, :, None], clamped, diff)

    arm_256 = np.stack((_downsample2x(ao), _downsample2x(rough), _downsample2x(metal)), axis=-1)
    nor_256 = clamp_nor_gl(height_to_normal(_downsample2x(relief), strength=1.5), min_z=0.78)
    emit_256 = np.clip(_downsample2x(emit), 0.0, 1.0)

    diff_img = pack_jpeg_image("vcpd_details_diff", np.flipud(np.clip(diff, 0.0, 1.0)), "sRGB", quality=90)
    arm_img = pack_jpeg_image("vcpd_details_arm", np.flipud(np.clip(arm_256, 0.0, 1.0)), "Non-Color", quality=88)
    nor_img = pack_jpeg_image("vcpd_details_nor_gl", np.flipud(nor_256), "Non-Color", quality=88)
    emit_img = pack_jpeg_image("vcpd_details_emit", np.flipud(emit_256), "sRGB", quality=94)

    mat = make_arm_pbr_mat("mat_vcpd_details", diff_img, arm_img, nor_img, 0.45, ext="CLIP")
    _wire_emission_img(mat, emit_img, 4.0)
    return mat


def build_vcpd_static_materials() -> dict[str, bpy.types.Material]:
    """Midnight-blue flat glass + separated vivid red/blue roof strobe emissive materials."""
    return {
        "vcpd_glass": make_tinted_glass_mat(
            "mat_vcpd_glass", (0.008, 0.018, 0.036, 1.0), 0.06, 0.0, ior=1.52, alpha=0.88, specular_ior_level=0.80
        ),
        "vcpd_strobe_red": make_emissive_mat(
            "mat_vcpd_strobe_red", (0.72, 0.015, 0.02, 1.0), 0.14, (1.0, 0.025, 0.04, 1.0), 2.8
        ),
        "vcpd_strobe_blue": make_emissive_mat(
            "mat_vcpd_strobe_blue", (0.015, 0.18, 0.86, 1.0), 0.14, (0.03, 0.30, 1.0, 1.0), 2.8
        ),
    }
