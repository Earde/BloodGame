"""Procedural textures, glyph rasterizer, and ARM-occluded materials for fuel_store.glb."""

from __future__ import annotations

import math
import os
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import SOURCES_DIR, hex_to_linear
from lib.pbr_materials import make_tinted_glass_mat
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, pack_rgb_png, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")

_GLYPHS = {
    "V": [(0.08, 0, 0.50, 1), (0.92, 0, 0.50, 1)],
    "I": [(0.50, 0, 0.50, 1), (0.20, 0, 0.80, 0), (0.20, 1, 0.80, 1)],
    "C": [
        (0.88, 0.16, 0.68, 0), (0.68, 0, 0.32, 0), (0.32, 0, 0.12, 0.22), (0.12, 0.22, 0.12, 0.78),
        (0.12, 0.78, 0.32, 1), (0.32, 1, 0.68, 1), (0.68, 1, 0.88, 0.84),
    ],
    "E": [(0.18, 0, 0.18, 1), (0.18, 0, 0.86, 0), (0.18, 0.50, 0.72, 0.50), (0.18, 1, 0.86, 1)],
    "F": [(0.18, 0, 0.18, 1), (0.18, 0, 0.86, 0), (0.18, 0.50, 0.74, 0.50)],
    "L": [(0.18, 0, 0.18, 1), (0.18, 1, 0.86, 1)],
    "U": [
        (0.16, 0, 0.16, 0.76), (0.16, 0.76, 0.36, 1), (0.36, 1, 0.64, 1),
        (0.64, 1, 0.84, 0.76), (0.84, 0.76, 0.84, 0),
    ],
    "2": [
        (0.14, 0.20, 0.34, 0), (0.34, 0, 0.72, 0), (0.72, 0, 0.88, 0.22),
        (0.88, 0.22, 0.76, 0.44), (0.76, 0.44, 0.14, 1), (0.14, 1, 0.88, 1),
    ],
    "4": [(0.70, 0, 0.12, 0.66), (0.12, 0.66, 0.90, 0.66), (0.70, 0, 0.70, 1)],
    "/": [(0.76, 0.04, 0.24, 0.96)],
    "7": [(0.14, 0, 0.88, 0), (0.88, 0, 0.34, 1)],
}


def _text_dist(h: int, w: int, text: str, x0: float, y0: float, ch: float, cw: float, gap: float) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.full((h, w), 1e9, np.float32)
    cx = x0
    for char in text:
        if char == " ":
            cx += cw * 0.52
            continue
        for ax, ay, bx, by in _GLYPHS.get(char, ()):
            px0, py0, dx, dy = cx + ax * cw, y0 + ay * ch, (bx - ax) * cw, (by - ay) * ch
            t = np.clip(((xx - px0) * dx + (yy - py0) * dy) / max(1e-6, dx * dx + dy * dy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (px0 + t * dx), yy - (py0 + t * dy)))
        cx += cw + gap
    return dist


def _wire_emission(mat: bpy.types.Material, img: bpy.types.Image, strength: float, ext: str = "REPEAT") -> None:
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


def _build_walls_mat() -> bpy.types.Material:
    sd = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 512)
    sa = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 512)
    sn = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)
    cd = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 512)
    cn = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)
    diff = np.empty((512, 512, 3), np.float32)
    arm = np.empty((512, 512, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)
    sl = 0.2126 * sd[:, :, 0] + 0.7152 * sd[:, :, 1] + 0.0722 * sd[:, :, 2]
    cl = 0.2126 * cd[:, :, 0] + 0.7152 * cd[:, :, 1] + 0.0722 * cd[:, :, 2]

    diff[:256] = hex_rgb_srgb("#ddd0ba")[None, None, :] + np.clip((sl[:256] - sl.mean()) * 0.42, -0.05, 0.05)[:, :, None]
    r_stucco = np.clip(0.87 + (sa[:256, :, 1] - sa[:, :, 1].mean()) * 0.18, 0.84, 0.90)
    arm[:256] = np.stack((np.clip(0.86 + sa[:256, :, 0] * 0.12, 0.86, 1.0), r_stucco, np.zeros((256, 512), np.float32)), -1)
    nor[:128] = clamp_nor_gl(sn[:128], 0.70)

    diff[256:410] = hex_rgb_srgb("#d98276")[None, None, :] + np.clip((cl[256:410] - cl.mean()) * 0.28, -0.05, 0.05)[:, :, None]
    arm[256:410] = np.stack((np.clip(0.88 + sa[256:410, :, 0] * 0.10, 0.86, 1.0), np.full((154, 512), 0.85, np.float32), np.zeros((154, 512), np.float32)), -1)
    nor[128:205] = clamp_nor_gl(cn[128:205], 0.68)

    rn = tileable_fbm(102, 512, 12, 24, 3, 41)
    diff[410:] = hex_rgb_srgb("#8c9096")[None, None, :] + rn[:, :, None] * 0.08
    arm[410:] = np.stack((np.clip(0.84 + rn * 0.12, 0.78, 0.98), np.full((102, 512), 0.92, np.float32), np.zeros((102, 512), np.float32)), -1)
    nor[205:] = clamp_nor_gl(height_to_normal(rn[::2, ::2], 1.1), 0.76)

    diff_img = pack_jpeg_image("fuel_walls_diff", clamp_dielectric_srgb(diff), "sRGB", 88)
    arm_img = pack_rgb_png("fuel_walls_arm", arm, "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("fuel_walls_nor_gl", nor, "Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat("mat_fuel_walls", diff_img, arm_img, nor_img, 0.68, zero_emission=True)


def _build_trim_mat() -> bpy.types.Material:
    diff = np.empty((256, 256, 3), np.float32)
    arm = np.empty((256, 256, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)
    nt = tileable_fbm(256, 256, 8, 8, 3, 73)
    br = tileable_fbm(52, 256, 2, 48, 2, 19)
    bands = (
        (slice(0, 52), "#3b958f", 0.90, 0.36, 0.18, nt[:52] * 0.05),
        (slice(52, 104), "#d66a5e", 0.90, 0.40, 0.10, nt[52:104] * 0.05),
        (slice(156, 208), "#cbd1d9", 0.94, 0.20, 0.92, br * 0.06),
        (slice(208, 256), "#233c46", 0.88, 0.42, 0.28, nt[208:] * 0.03),
    )
    for sl, hx, ao, rough, metal, nv in bands:
        h_s = nv.shape[0]
        diff[sl] = hex_rgb_srgb(hx)[None, None, :] + nv[:, :, None]
        arm[sl] = np.stack((np.full((h_s, 256), ao, np.float32), np.full((h_s, 256), rough, np.float32), np.full((h_s, 256), metal, np.float32)), -1)

    stripe = (np.floor(np.linspace(0.0, 12.0, 256, endpoint=False, dtype=np.float32)[None, :]) % 2 == 0).astype(np.float32)
    diff[104:156] = stripe[:, :, None] * hex_rgb_srgb("#d98276") + (1.0 - stripe[:, :, None]) * hex_rgb_srgb("#e0d6c4") + nt[104:156, :, None] * 0.04
    arm[104:156] = np.stack((np.full((52, 256), 0.90, np.float32), np.full((52, 256), 0.82, np.float32), np.zeros((52, 256), np.float32)), -1)
    nor[:] = clamp_nor_gl(height_to_normal(nt * 0.4, 0.7), 0.82)

    diff_img = pack_jpeg_image("fuel_trim_diff", clamp_dielectric_srgb(diff), "sRGB", 92)
    arm_img = pack_rgb_png("fuel_trim_arm", arm, "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("fuel_trim_nor_gl", nor, "Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat("mat_fuel_trim", diff_img, arm_img, nor_img, 0.40, zero_emission=True)


def _draw_shelves(h: int, w: int, cooler: bool) -> np.ndarray:
    rng = np.random.default_rng(17 if cooler else 29)
    img = np.broadcast_to(hex_rgb_srgb("#1e2d38" if cooler else "#2d2a2e"), (h, w, 3)).copy()
    hexes = ["#4ec4cf", "#e36e62", "#f0b94b", "#59b879", "#e6e0d2", "#5086c8"] if cooler else ["#e06a5c", "#f0bf4d", "#4ca89f", "#e8d6a8", "#cc5248", "#5b89c4"]
    pal = [hex_rgb_srgb(c) for c in hexes]
    cols = 14 if cooler else 10
    for r in range(4):
        y0, y1 = int(r * h / 4) + 8, int((r + 1) * h / 4) - 10
        if cooler:
            img[y0 - 4 : y0, 4 : w - 4] = hex_rgb_srgb("#e6f2f0")
        img[y1 : y1 + 6, :] = hex_rgb_srgb("#b8bfc6")
        for c in range(cols):
            x0, x1 = int(6 + c * (w - 12) / cols) + 2, int(6 + (c + 1) * (w - 12) / cols) - 2
            col = pal[(r * 3 + c + int(rng.integers(0, 2))) % len(pal)]
            top = y0 + int(rng.integers(4, 14))
            img[top:y1, x0:x1] = col
            band = top + (y1 - top) // 3
            img[band : band + 5, x0:x1] = np.clip(col * 0.65 + 0.30, 0.0, 1.0)
            img[y1 + 1 : y1 + 5, x0 + 2 : x1 - 2] = hex_rgb_srgb("#e2d4ad")
    if cooler:
        for d in (0, w // 3, (2 * w) // 3, w - 6):
            img[:, d : d + 6] = hex_rgb_srgb("#9aa4ad")
    return img


def _draw_backwall_art() -> tuple[np.ndarray, np.ndarray]:
    """256x208 atlas: menu/price board (top), sunset poster (BL), retro clock (BR)."""
    p = np.broadcast_to(hex_rgb_srgb("#1c2b33"), (256, 208, 3)).copy()
    arm = np.stack((np.full((256, 208), 0.92, np.float32), np.full((256, 208), 0.56, np.float32), np.full((256, 208), 0.04, np.float32)), -1)
    cream, coral, aqua, gold, slate = (hex_rgb_srgb(h) for h in ("#e6dac4", "#dc6558", "#48b9b2", "#eab854", "#243742"))
    p[4:124, 4:204] = slate
    p[8:120, 8:200] = hex_rgb_srgb("#1a262e")
    p[10:34, 10:198] = coral
    p[34:37, 10:198] = aqua
    p[42:114, 103:105] = aqua

    dm = np.minimum(_text_dist(128, 208, "VICE", 18.0, 14.0, 16.0, 9.0, 2.5), _text_dist(128, 208, "FUEL", 68.0, 14.0, 16.0, 9.0, 2.5))
    ds = _text_dist(128, 208, "24/7", 142.0, 14.0, 16.0, 8.5, 2.2)
    p[:128] = np.where((ds < 1.8)[:, :, None], hex_rgb_srgb("#ffe8c8"), np.where((dm < 1.9)[:, :, None], cream, p[:128]))
    for cx0 in (14, 110):
        for i, (bc, wl) in enumerate(((cream, 52), (aqua, 46), (cream, 56), (gold, 42))):
            ry = 45 + i * 18
            p[ry : ry + 6, cx0 : cx0 + 7] = coral if i % 2 == 0 else aqua
            p[ry + 1 : ry + 5, cx0 + 11 : cx0 + 11 + wl] = bc
            p[ry + 1 : ry + 6, cx0 + 69 : cx0 + 84] = gold if i % 2 == 0 else cream

    p[132:252, 4:100] = cream
    yy, xx = np.mgrid[0:108, 0:84].astype(np.float32)
    sky = coral[None, None, :] * (1.0 - yy[:, :, None] / 107.0) + gold[None, None, :] * (yy[:, :, None] / 107.0)
    pic = np.where((np.hypot(xx - 42.0, yy - 50.0) < 16.5)[:, :, None], hex_rgb_srgb("#f2e0a8"), sky)
    wave = (np.sin(yy * 0.95) * 0.5 + 0.5) * (np.abs(xx - 42.0) < np.maximum(6.0, 24.0 - (yy - 60.0) * 0.25))
    pic = np.where((yy >= 60.0)[:, :, None], hex_rgb_srgb("#2c8c8e") * (0.85 + 0.25 * wave[:, :, None]), pic)
    for sx, lean, ty in ((4.0, 16.0, 28.0), (80.0, -14.0, 38.0)):
        trunk_x = sx + lean * ((108.0 - yy) / (108.0 - ty)) ** 1.4
        pic = np.where(((yy > ty) & (np.abs(xx - trunk_x) < 2.2))[:, :, None], slate, pic)
        for ang in (-2.5, -1.9, -1.2, -0.5, 0.15, 0.7):
            dx_f, dy_f = xx - (sx + lean), yy - ty
            rr, th = np.hypot(dx_f, dy_f), np.arctan2(dy_f, dx_f)
            dth = np.abs(np.arctan2(np.sin(th - ang), np.cos(th - ang)))
            pic = np.where(((rr < 19.0) & (dth < 0.17 * (1.0 - rr / 22.0)))[:, :, None], slate, pic)
    pic[96:, :] = hex_rgb_srgb("#23323b")
    p[138:246, 10:94] = pic

    cy, cx = np.mgrid[128:256, 104:208].astype(np.float32)
    dy, dx = cy - 192.0, cx - 156.0
    rad = np.hypot(dx, dy)
    clk = np.where((rad < 37.5)[:, :, None], cream, np.where((rad < 41.0)[:, :, None], slate, np.where((rad < 48.0)[:, :, None], aqua, p[128:, 104:])))
    for k in range(12):
        ux, uy = math.cos(k * math.pi / 6.0), math.sin(k * math.pi / 6.0)
        pr, pe = dx * ux + dy * uy, np.abs(-dx * uy + dy * ux)
        clk = np.where(((pr > (26.0 if k % 3 == 0 else 29.0)) & (pr < 35.0) & (pe < (2.0 if k % 3 == 0 else 1.2)))[:, :, None], coral if k % 3 == 0 else slate, clk)
    for ang, lng, hw, hc in ((math.radians(60.0), 21.0, 2.2, slate), (math.radians(-30.0), 30.0, 1.5, slate), (math.radians(-140.0), 26.0, 1.0, coral)):
        ux, uy = math.cos(ang), math.sin(ang)
        pr, pe = dx * ux + dy * uy, np.abs(-dx * uy + dy * ux)
        clk = np.where(((pr > -3.0) & (pr < lng) & (pe < hw))[:, :, None], hc, clk)
    p[128:, 104:] = np.where((rad < 4.2)[:, :, None], coral, clk)
    arm[128:, 104:, 1] = np.where(rad < 48.0, 0.28, 0.56)
    arm[128:, 104:, 2] = np.where((rad >= 41.0) & (rad < 48.0), 0.35, 0.04)
    return p, arm


def _build_interior_mat() -> bpy.types.Material:
    diff = np.empty((512, 512, 3), np.float32)
    arm = np.empty((512, 512, 3), np.float32)
    yy, xx = np.mgrid[0:256, 0:256]
    grout = ((xx % 32) < 2) | ((yy % 32) < 2)
    chk = np.where((((xx // 32) + (yy // 32)) % 2)[:, :, None] == 0, hex_rgb_srgb("#dcd2be"), hex_rgb_srgb("#c97e6e"))
    chk[grout] = hex_rgb_srgb("#8c8376")
    diff[256:, :256] = chk
    arm[256:, :256] = np.stack((np.full((256, 256), 0.90), np.where(grout, 0.78, 0.38), np.where(grout, 0.0, 0.02)), -1)
    diff[256:, 256:] = _draw_shelves(256, 256, True)
    arm[256:, 256:] = np.stack((np.full((256, 256), 0.92), np.full((256, 256), 0.34), np.full((256, 256), 0.10)), -1)
    diff[:256, :256] = _draw_shelves(256, 256, False)
    arm[:256, :256] = np.stack((np.full((256, 256), 0.88), np.full((256, 256), 0.56), np.zeros((256, 256))), -1)
    q = np.empty((256, 48, 3), np.float32)
    for sl, hx in ((slice(0, 64), "#ddd2be"), (slice(64, 128), "#469590"), (slice(128, 192), "#353940"), (slice(192, 256), "#606a72")):
        q[sl] = hex_rgb_srgb(hx)
    diff[:256, 256:304] = q
    arm[:256, 256:304] = np.stack((np.full((256, 48), 0.90), np.full((256, 48), 0.48), np.full((256, 48), 0.18)), -1)
    diff[:256, 304:], arm[:256, 304:] = _draw_backwall_art()
    diff, arm = np.flipud(diff), np.flipud(arm)
    nor = clamp_nor_gl(height_to_normal(tileable_fbm(256, 256, 16, 16, 2, 13) * 0.3, 0.5), 0.85)
    diff_img = pack_jpeg_image("fuel_int_diff", clamp_dielectric_srgb(diff), "sRGB", 90)
    arm_img = pack_rgb_png("fuel_int_arm", arm, "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("fuel_int_nor_gl", nor, "Non-Color", flip_y=True, verify=True)
    return make_arm_pbr_mat("mat_fuel_interior", diff_img, arm_img, nor_img, 0.35, zero_emission=True)


def _build_glass_mat() -> bpy.types.Material:
    mat = make_tinted_glass_mat(
        "mat_fuel_glass",
        hex_to_linear("#22384c"),
        roughness=0.05,
        metallic=0.0,
        ior=1.52,
        alpha=0.58,
        specular_ior_level=0.85,
    )
    mat.use_backface_culling = False
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is not None and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    return mat


def _build_sign_mat() -> bpy.types.Material:
    h, w = 256, 1024
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    rx, ry = w * 0.5 - 102.0, h * 0.5 - 102.0
    sdf = np.hypot(np.maximum(np.abs(xx - w * 0.5) - rx, 0.0), np.maximum(np.abs(yy - h * 0.5) - ry, 0.0)) - 96.0
    grad = np.clip(1.0 - np.abs(yy / (h - 1.0) - 0.45) * 0.35, 0.80, 1.0)[:, :, None]
    bg = hex_rgb_srgb("#1e3842")[None, None, :] * grad
    emit = np.zeros((h, w, 3), np.float32)
    coral, hot_coral = hex_rgb_srgb("#f25444"), hex_rgb_srgb("#ff5a46")
    aqua, hot_aqua = hex_rgb_srgb("#48e0d4"), hex_rgb_srgb("#5af0e4")
    shadow, white_hot = hex_rgb_srgb("#0d1a20"), hex_rgb_srgb("#fff4e6")

    def _mix_d(mask: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(mask, 0.0, 1.0)[:, :, None]
        bg[:] = bg * (1.0 - a) + col[None, None, :] * a

    def _mix_e(mask: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(mask, 0.0, 1.0)[:, :, None]
        emit[:] = np.maximum(emit, col[None, None, :] * a)

    outer_t, inner_t = 1.0 - (np.abs(sdf + 10.0) - 4.8) / 1.4, 1.0 - (np.abs(sdf + 23.0) - 2.6) / 1.2
    _mix_d(sdf + 3.0, hex_rgb_srgb("#2c5864"))
    _mix_d(outer_t, coral)
    _mix_e(outer_t, hot_coral)
    _mix_e(1.0 - (np.abs(sdf + 10.0) - 1.8) / 1.2, white_hot * 0.85)
    _mix_d(inner_t, aqua)
    _mix_e(inner_t, hot_aqua * 0.92)
    div = np.clip(1.0 - np.maximum(np.abs(xx - 688.0) - 3.2, np.abs(yy - 128.0) - 82.0) / 1.5, 0.0, 1.0)
    bg[(xx > 688.0) & (sdf + 23.0 < 0.0)] *= 0.84
    _mix_d(div, aqua)
    _mix_e(div, hot_aqua * 0.85)

    dv = _text_dist(h, w, "VICE FUEL", 80.0, 56.0, 144.0, 58.0, 9.5)
    ds = np.minimum(_text_dist(h, w, "24", 754.0, 44.0, 68.0, 62.0, 22.0), _text_dist(h, w, "/7", 754.0, 144.0, 68.0, 62.0, 22.0))
    _mix_d((12.5 - np.roll(np.roll(dv, 6, 0), 5, 1)) / 1.8, shadow)
    _mix_d((10.5 - dv) / 1.4, coral)
    _mix_d((8.2 - np.roll(np.roll(ds, 4, 0), 4, 1)) / 1.6, shadow)
    _mix_d((6.6 - ds) / 1.3, aqua)
    _mix_e((10.2 - dv) / 1.4, hot_coral)
    _mix_e((3.2 - dv) / 1.2, white_hot * 0.90)
    _mix_e((6.4 - ds) / 1.3, hot_aqua)
    _mix_e((2.0 - ds) / 1.1, white_hot * 0.82)

    diff_img = pack_jpeg_image("fuel_sign_diff", np.flipud(np.clip(bg, 0.0, 1.0)), "sRGB", 94)
    emit_img = pack_rgb_png("fuel_sign_emit", np.clip(emit, 0.0, 1.0), "sRGB", flip_y=False, verify=True)
    rough = np.where(emit.max(axis=2) > 0.12, 0.14, 0.30).astype(np.float32)
    arm_img = pack_rgb_png("fuel_sign_arm", np.stack((np.full((h, w), 0.94, np.float32), rough, np.zeros((h, w), np.float32)), -1), "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("fuel_sign_nor_gl", clamp_nor_gl(height_to_normal(tileable_fbm(128, 256, 16, 32, 2, 53) * 0.10, 0.40), 0.90), "Non-Color", flip_y=False, verify=True)
    mat = make_arm_pbr_mat("mat_fuel_sign", diff_img, arm_img, nor_img, 0.08, ext="CLIP", double_sided=False)
    mat.use_backface_culling = True
    _wire_emission(mat, emit_img, 1.65, ext="CLIP")
    return mat


def _build_lights_mat() -> bpy.types.Material:
    h, w = 64, 64
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32) / 63.0
    rgb = np.clip(hex_rgb_srgb("#ffebc4")[None, None, :] * (1.0 - 0.18 * (np.abs(xx - 0.5) + np.abs(yy - 0.5)))[:, :, None], 0.0, 1.0)
    img = pack_jpeg_image("fuel_lights_diff", rgb, "sRGB", 90)
    arm_img = pack_rgb_png("fuel_lights_arm", np.stack((np.ones((h, w), np.float32), np.full((h, w), 0.14, np.float32), np.zeros((h, w), np.float32)), -1), "Non-Color", flip_y=True, verify=True)
    nor_img = pack_rgb_png("fuel_lights_nor_gl", clamp_nor_gl(height_to_normal(tileable_fbm(h, w, 8, 8, 2, 37) * 0.14, 0.45), 0.90), "Non-Color", flip_y=True, verify=True)
    mat = make_arm_pbr_mat("mat_fuel_lights", img, arm_img, nor_img, 0.06)
    _wire_emission(mat, img, 2.2)
    return mat
