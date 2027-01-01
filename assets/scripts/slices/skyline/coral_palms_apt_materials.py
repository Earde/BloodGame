"""ARM-occluded PBR materials & crisp SDF signage for coral_palms_apt.glb (F08b)."""

from __future__ import annotations

import os
import bpy
import numpy as np

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import SOURCES_DIR
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, text_dist, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
MARBLE_DIR = os.path.join(SOURCES_DIR, "textures", "marble_01")
WOOD_DIR = os.path.join(SOURCES_DIR, "textures", "wood_planks")
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")

# UV V-bands for apt_walls_pbr (1024x512).
WV_CREAM = (0.02, 0.22)
WV_SEAFOAM = (0.24, 0.42)
WV_MARBLE = (0.44, 0.66)
WV_CEDAR = (0.68, 0.84)
WV_PLINTH = (0.86, 0.98)

# UV V-bands for apt_trim_brass_pbr (512x512).
TV_SAGE = (0.02, 0.13)
TV_FERN = (0.14, 0.21)
TV_BRASS = (0.22, 0.40)
TV_STEEL = (0.42, 0.60)
TV_INTERCOM = (0.62, 0.80)
TV_GLASS = (0.82, 0.98)


def _sample_band_tiled(src: np.ndarray, bh: int, w: int, tiles_x: int = 4) -> np.ndarray:
    tw = max(1, w // tiles_x)
    sh, sw = src.shape[0], src.shape[1]
    iy = np.linspace(0, sh - 1, bh).astype(np.int32)
    ix = np.linspace(0, sw - 1, tw).astype(np.int32)
    out = np.tile(src[np.ix_(iy, ix)], (1, tiles_x, 1))
    if out.shape[1] < w:
        out = np.pad(out, ((0, 0), (0, w - out.shape[1]), (0, 0)), mode="wrap")
    return out[:, :w, :]


def _fill_band(arr: np.ndarray, vr: tuple[float, float], src: np.ndarray, tiles_x: int = 4) -> None:
    h, w = arr.shape[0], arr.shape[1]
    y0, y1 = max(0, int(round(vr[0] * h))), min(h, int(round(vr[1] * h)))
    arr[y0:y1, :, :] = _sample_band_tiled(src, max(1, y1 - y0), w, tiles_x=tiles_x)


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


def build_apt_walls_mat() -> bpy.types.Material:
    """1024x512 JPEG atlas: cream/seafoam stucco, Art Deco diamond marble lobby, cedar staves & coral plinth."""
    h, w = 512, 1024
    st_d = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 256, 3)
    st_a = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 256, 3)
    st_n = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256, 3)
    mb_d = load_image_np(os.path.join(MARBLE_DIR, "marble_01_diffuse_1k.jpg"), "sRGB", 256, 3)
    mb_a = load_image_np(os.path.join(MARBLE_DIR, "marble_01_arm_1k.jpg"), "Non-Color", 256, 3)
    mb_n = load_image_np(os.path.join(MARBLE_DIR, "marble_01_nor_gl_1k.png"), "Non-Color", 256, 3)
    wd_d = load_image_np(os.path.join(WOOD_DIR, "wood_planks_diffuse_1k.jpg"), "sRGB", 256, 3)
    wd_a = load_image_np(os.path.join(WOOD_DIR, "wood_planks_arm_1k.jpg"), "Non-Color", 256, 3)
    wd_n = load_image_np(os.path.join(WOOD_DIR, "wood_planks_nor_gl_1k.png"), "Non-Color", 256, 3)
    co_d = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 256, 3)
    co_n = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256, 3)

    sl = 0.2126 * st_d[:, :, 0] + 0.7152 * st_d[:, :, 1] + 0.0722 * st_d[:, :, 2]
    mottle = tileable_fbm(256, 256, 6, 6, 3, 53)[:, :, None]
    sl_var = np.clip((sl - sl.mean()) * 0.44, -0.06, 0.06)[:, :, None] + mottle * 0.055
    cl = 0.2126 * co_d[:, :, 0] + 0.7152 * co_d[:, :, 1] + 0.0722 * co_d[:, :, 2]
    cl_var = np.clip((cl - cl.mean()) * 0.42, -0.07, 0.07)[:, :, None]

    cream = np.clip(hex_rgb_srgb("#dfd5c3")[None, None, :] * (1.0 + sl_var), 0.16, 0.90)
    seafoam = np.clip(hex_rgb_srgb("#8bc2b8")[None, None, :] * (1.0 + sl_var * 0.9), 0.16, 0.88)
    plinth = np.clip(hex_rgb_srgb("#9e9282")[None, None, :] * (1.0 + cl_var), 0.18, 0.82)

    # Bold warm cream Art Deco marble tile with seafoam-jade corner diamonds, terrazzo flecks & double brass inlay.
    mb_srgb = np.power(np.clip(mb_d, 0.0, 1.0), 1.0 / 2.2)
    mb_mean = mb_srgb.mean(axis=(0, 1), keepdims=True)
    marble = np.clip(
        hex_rgb_srgb("#e4d8c0")[None, None, :] * 0.62
        + ((mb_srgb - mb_mean) * 1.7 + mb_mean) * 0.38 * np.array([1.06, 1.02, 0.92], np.float32),
        0.22, 0.89,
    )
    rng = np.random.default_rng(8201)
    speck = rng.random((256, 256))
    marble[speck > 0.985] = hex_rgb_srgb("#5c746c")
    marble[speck < 0.012] = hex_rgb_srgb("#b8a484")
    yy, xx = np.mgrid[0:256, 0:256]
    cx_d = np.minimum(xx, 255 - xx)
    cy_d = np.minimum(yy, 255 - yy)
    corner_diam = (cx_d + cy_d) < 42
    inner_diam = (np.abs(xx - 127.5) + np.abs(yy - 127.5)) < 26
    inlay_outer = (xx < 6) | (xx >= 250) | (yy < 6) | (yy >= 250)
    inlay_inner = (((xx >= 16) & (xx < 20)) | ((xx >= 236) & (xx < 240)) | ((yy >= 16) & (yy < 20)) | ((yy >= 236) & (yy < 240)))
    inlay_edge = (np.abs((cx_d + cy_d) - 42) < 3) | (np.abs((np.abs(xx - 127.5) + np.abs(yy - 127.5)) - 26) < 2)
    marble[corner_diam | inner_diam] = hex_rgb_srgb("#4f827a")
    marble[inlay_outer | inlay_inner | inlay_edge] = hex_rgb_srgb("#c49a4c")

    # Weathered cedar water-tower staves.
    wd_srgb = np.power(np.clip(wd_d, 0.0, 1.0), 1.0 / 2.2)
    wd_lum = 0.2126 * wd_srgb[:, :, 0] + 0.7152 * wd_srgb[:, :, 1] + 0.0722 * wd_srgb[:, :, 2]
    cedar = np.clip(hex_rgb_srgb("#8c6142")[None, None, :] * (0.62 + wd_lum[:, :, None] * 0.76), 0.16, 0.78)
    stave_seam = (xx % 32) < 2
    cedar[stave_seam] *= 0.55

    diff = np.zeros((h, w, 3), dtype=np.float32)
    arm = np.zeros((h, w, 3), dtype=np.float32)
    nor = np.zeros((h, w, 3), dtype=np.float32)
    nor[:, :, 2] = 1.0

    arm_st = np.stack((np.clip(st_a[:, :, 0], 0.72, 1.0), np.clip(0.76 + st_a[:, :, 1] * 0.14, 0.78, 0.92), np.zeros((256, 256))), -1)
    arm_mb = np.stack((np.clip(mb_a[:, :, 0], 0.80, 1.0), np.clip(0.30 + mb_a[:, :, 1] * 0.12, 0.30, 0.42), np.zeros((256, 256))), -1)
    brass_mask = inlay_outer | inlay_inner | inlay_edge
    arm_mb[brass_mask, 1] = 0.38
    arm_mb[brass_mask, 2] = 0.62
    arm_wd = np.stack((np.clip(wd_a[:, :, 0], 0.68, 1.0), np.clip(0.80 + wd_a[:, :, 1] * 0.14, 0.78, 0.94), np.zeros((256, 256))), -1)
    arm_pl = np.stack((np.clip(0.68 + cl * 0.26, 0.65, 1.0), np.full((256, 256), 0.88), np.zeros((256, 256))), -1)

    for vr, src_d, src_a, src_n, tx in (
        (WV_CREAM, cream, arm_st, st_n, 4),
        (WV_SEAFOAM, seafoam, arm_st, st_n, 4),
        (WV_MARBLE, marble, arm_mb, mb_n, 4),
        (WV_CEDAR, cedar, arm_wd, wd_n, 4),
        (WV_PLINTH, plinth, arm_pl, co_n, 6),
    ):
        _fill_band(diff, vr, src_d, tiles_x=tx)
        _fill_band(arm, vr, src_a, tiles_x=tx)
        _fill_band(nor, vr, src_n, tiles_x=tx)

    return _make_packed_arm_mat("apt_walls_pbr", clamp_dielectric_srgb(diff), arm, nor, nor_str=0.68, arm_dim=256)


def build_apt_trim_mat() -> bpy.types.Material:
    """512x512 JPEG atlas: sage coping/wainscot, satin brushed brass, steel, split intercom+mailbox panel, glass."""
    sz = 512
    br = tileable_fbm(sz, sz, 6, 28, 2, 71)
    diff = np.zeros((sz, sz, 3), dtype=np.float32)
    arm = np.zeros((sz, sz, 3), dtype=np.float32)
    nor = np.zeros((sz, sz, 3), dtype=np.float32)
    nor[:, :, 2] = 1.0

    sage = np.clip(hex_rgb_srgb("#4a847e")[None, None, :] * (0.94 + br[:, :, None] * 0.12), 0.16, 0.82)
    fern = np.clip(hex_rgb_srgb("#3e7d3c")[None, None, :] * (0.86 + br[:, :, None] * 0.28), 0.16, 0.72)
    # Satin-brushed architectural bronze/brass prevents dark-interior HDRI orange/black mirror smearing.
    brass = np.clip(hex_rgb_srgb("#cfa658")[None, None, :] * (0.91 + br[:, :, None] * 0.16), 0.24, 0.88)
    steel = np.clip(hex_rgb_srgb("#5c6770")[None, None, :] * (0.88 + br[:, :, None] * 0.20), 0.20, 0.76)
    glass = np.clip(hex_rgb_srgb("#1f3a52")[None, None, :] * (0.92 + br[:, :, None] * 0.08), 0.12, 0.42)
    # Split TV_GLASS horizontally: left [0..0.48] dark glass, right [0.52..1.0] Art Deco Miami coastal poster artwork.
    yy_g, xx_g = np.mgrid[0:sz, 0:sz]
    yg0, yg1 = int(TV_GLASS[0] * sz), int(TV_GLASS[1] * sz)
    gh = max(1, yg1 - yg0)
    gv = (yy_g - yg0) / float(gh)
    gu = xx_g / float(sz)
    pu = (gu - 0.52) / 0.48
    in_art = (yy_g >= yg0) & (yy_g < yg1) & (gu >= 0.52)
    # Warm golden sunburst sky bands -> coral horizon -> turquoise ocean waves + silhouetted coastal palm!
    sun_r = np.sqrt(np.square((pu - 0.50) * 1.1) + np.square((gv - 0.44) * 1.4))
    sun_ang = np.arctan2(gv - 0.44, pu - 0.50)
    rays = 0.5 + 0.5 * np.cos(sun_ang * 10.0)
    art_rgb = np.zeros_like(glass)
    sky_t = np.clip((gv - 0.36) / 0.64, 0.0, 1.0)
    art_rgb = (hex_rgb_srgb("#ff9f72")[None, None, :] * (1.0 - sky_t[:, :, None]) + hex_rgb_srgb("#55a9c4")[None, None, :] * sky_t[:, :, None])
    art_rgb = np.clip(art_rgb + hex_rgb_srgb("#ffd97d")[None, None, :] * (rays * np.clip(1.0 - sun_r * 1.1, 0.0, 1.0))[:, :, None] * 0.45, 0.12, 0.90)
    sun_disc = in_art & (sun_r < 0.24)
    art_rgb[sun_disc] = hex_rgb_srgb("#ffe29a")
    ocean = in_art & (gv < 0.36)
    wave = np.sin(pu * 18.0 + gv * 24.0) > 0.35
    art_rgb[ocean] = hex_rgb_srgb("#1f7e86")
    art_rgb[ocean & wave] = hex_rgb_srgb("#48b2b6")
    # Dark silhouetted palm trunk & arched fronds framing the poster!
    trunk = in_art & (gv > 0.16) & (gv < 0.72) & (np.abs(pu - (0.24 + 0.09 * np.sin((gv - 0.16) * 2.8))) < 0.032)
    fronds = np.zeros((sz, sz), dtype=bool)
    for fa, flen in ((0.2, 0.28), (1.0, 0.24), (2.2, 0.26), (3.2, 0.22), (-0.4, 0.25)):
        dfx = pu - 0.31
        dfy = gv - 0.70
        proj = dfx * np.cos(fa) + dfy * np.sin(fa)
        perp = -dfx * np.sin(fa) + dfy * np.cos(fa) + 0.55 * np.square(np.clip(proj, 0.0, 1.0))
        fronds |= in_art & (proj > 0.0) & (proj < flen) & (np.abs(perp) < (0.042 * (1.0 - proj / flen) + 0.008))
    art_rgb[trunk | fronds] = hex_rgb_srgb("#1b2b34")
    glass_band = np.where(in_art[:, :, None], art_rgb, glass)

    # Split TV_INTERCOM horizontally: left [0..0.48] intercom directory, right [0.52..1.0] 4x3 brass mailbox grid.
    panel = brass.copy()
    yy, xx = np.mgrid[0:sz, 0:sz]
    y0, y1 = int(TV_INTERCOM[0] * sz), int(TV_INTERCOM[1] * sz)
    bh = max(1, y1 - y0)
    v = (yy - y0) / float(bh)
    u = xx / float(sz)
    in_band = (yy >= y0) & (yy < y1)

    # Left half: recessed intercom directory with speaker louver slits, 2x4 ivory nameplates, push-buttons & green LED.
    iu = u / 0.48
    in_ic = in_band & (u <= 0.48)
    ic_border = in_ic & ((iu < 0.06) | (iu > 0.94) | (v < 0.06) | (v > 0.94))
    panel[ic_border] = hex_rgb_srgb("#4a3a22")
    spk = in_ic & (iu > 0.16) & (iu < 0.84) & (v > 0.68) & (v < 0.89) & (((v * 44).astype(np.int32) % 2) == 0)
    panel[spk] = hex_rgb_srgb("#1d1915")
    led = in_ic & (iu > 0.44) & (iu < 0.56) & (v > 0.60) & (v < 0.65)
    panel[led] = hex_rgb_srgb("#40e092")
    for row in range(4):
        rv0 = 0.11 + row * 0.115
        for col in range(2):
            cu0 = 0.12 + col * 0.40
            card = in_ic & (iu > cu0) & (iu < cu0 + 0.27) & (v > rv0) & (v < rv0 + 0.08)
            btn = in_ic & (iu > cu0 + 0.29) & (iu < cu0 + 0.35) & (v > rv0 + 0.015) & (v < rv0 + 0.065)
            panel[card] = hex_rgb_srgb("#eee4ce")
            panel[btn] = hex_rgb_srgb("#2c2218")

    # Right half: crisp 4x3 brass mailbox compartment grid with dark seams, mail slots, unit tags & keyholes.
    mu = (u - 0.52) / 0.48
    in_mb = in_band & (u >= 0.52)
    mb_border = in_mb & ((mu < 0.025) | (mu > 0.975) | (v < 0.04) | (v > 0.96))
    panel[mb_border] = hex_rgb_srgb("#3e2f1a")
    for r in range(3):
        rv0 = 0.05 + r * 0.305
        rv1 = rv0 + 0.275
        for c in range(4):
            cu0 = 0.04 + c * 0.235
            cu1 = cu0 + 0.21
            cell = in_mb & (mu > cu0) & (mu < cu1) & (v > rv0) & (v < rv1)
            seam = in_mb & (mu > cu0 - 0.012) & (mu < cu1 + 0.012) & (v > rv0 - 0.014) & (v < rv1 + 0.014) & (~cell)
            panel[seam] = hex_rgb_srgb("#2a2014")
            slot = in_mb & (mu > cu0 + 0.03) & (mu < cu1 - 0.03) & (v > rv1 - 0.085) & (v < rv1 - 0.05)
            tag = in_mb & (mu > cu0 + 0.05) & (mu < cu1 - 0.05) & (v > rv0 + 0.10) & (v < rv0 + 0.15)
            key = in_mb & (mu > (cu0 + cu1) * 0.5 - 0.016) & (mu < (cu0 + cu1) * 0.5 + 0.016) & (v > rv0 + 0.025) & (v < rv0 + 0.07)
            panel[slot] = hex_rgb_srgb("#181410")
            panel[tag] = hex_rgb_srgb("#dfd6c0")
            panel[key] = hex_rgb_srgb("#241c14")

    def _put(vr, d, ao, ro, me, n_src=None):
        a0, a1 = max(0, int(round(vr[0] * sz))), min(sz, int(round(vr[1] * sz)))
        diff[a0:a1] = d[a0:a1]
        arm[a0:a1, :, 0] = ao
        arm[a0:a1, :, 1] = np.clip(ro + br[a0:a1] * 0.06, 0.05, 0.96)
        arm[a0:a1, :, 2] = me
        if n_src is not None:
            nor[a0:a1] = n_src[a0:a1]

    _put(TV_SAGE, sage, 0.92, 0.48, 0.06)
    _put(TV_FERN, fern, 0.86, 0.72, 0.0)
    _put(TV_BRASS, brass, 0.94, 0.44, 0.68, height_to_normal(br * 0.22, strength=0.6))
    _put(TV_STEEL, steel, 0.90, 0.42, 0.72, height_to_normal(br * 0.30, strength=0.9))
    _put(TV_INTERCOM, panel, 0.94, 0.42, 0.58)
    _put(TV_GLASS, glass_band, 0.98, 0.06, 0.08)
    arm[yg0:yg1, int(0.52 * sz):, 1] = 0.36
    arm[yg0:yg1, int(0.52 * sz):, 2] = 0.0

    return _make_packed_arm_mat("apt_trim_brass_pbr", clamp_dielectric_srgb(diff), arm, nor, nor_str=0.55, arm_dim=256)


def build_apt_sign_mat() -> bpy.types.Material:
    """Crisp SDF 'CORAL PALMS' coral/seafoam marquee sign on dark matte teal backing."""
    h, w = 128, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    diff = np.broadcast_to(hex_rgb_srgb("#060e14")[None, None, :], (h, w, 3)).copy()
    border_d = np.minimum(np.minimum(yy - 10.0, (h - 10.0) - yy), np.minimum(xx - 13.0, (w - 13.0) - xx))
    border_m = np.clip(1.0 - np.abs(border_d) / 5.5, 0.0, 1.0)
    diff = diff * (1.0 - border_m[:, :, None]) + np.array([0.13, 1.0, 0.94], np.float32)[None, None, :] * border_m[:, :, None]
    td = text_dist(h, w, "CORAL PALMS", x0=44.0, y0=34.0, cw=28.0, ch=60.0, pitch=39.5)
    coral = hex_rgb_srgb("#ff405e")
    txt_halo = np.clip(1.0 - td / 9.0, 0.0, 1.0) * 0.45
    txt_core = np.clip(1.0 - (td - 3.3) / 1.5, 0.0, 1.0)
    diff = np.clip(diff + coral[None, None, :] * txt_halo[:, :, None], 0.0, 1.0)
    diff = diff * (1.0 - txt_core[:, :, None]) + np.array([1.0, 0.42, 0.56], np.float32)[None, None, :] * txt_core[:, :, None]
    diff = np.flipud(diff)
    arm = np.stack((np.full((h, w), 0.96), np.full((h, w), 0.84), np.zeros((h, w))), -1).astype(np.float32)
    nor = np.full((h, w, 3), [0.5, 0.5, 1.0], np.float32)
    mat = _make_packed_arm_mat("apt_neon_sign_pbr", diff, arm, nor, nor_str=0.20, arm_dim=128, metallic_guard=0.0, ext="CLIP")
    sign_img = bpy.data.images.get("apt_neon_sign_pbr_diff")
    if sign_img is not None:
        _wire_emission(mat, sign_img, strength=0.0)
    return mat


def build_apt_window_glow_mat() -> bpy.types.Material:
    """512x512 coastal sky-reflective daytime glass albedo + SEPARATE warm night emissive texture."""
    sz = 512
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    u, v = xx / (sz - 1), yy / (sz - 1)
    diff = np.broadcast_to(hex_rgb_srgb("#264a6a")[None, None, :], (sz, sz, 3)).copy()
    em = np.zeros((sz, sz, 3), dtype=np.float32)

    lit_states = (
        (1.00, "#ffd480"), (0.00, "#08121c"), (0.92, "#ffc46c"), (0.00, "#08121c"),
        (0.00, "#08121c"), (1.00, "#ffe09a"), (0.86, "#ffb960"), (0.98, "#ffd07c"),
    )
    sky_lo = hex_rgb_srgb("#264a6a")
    sky_hi = hex_rgb_srgb("#3c6b90")
    for row in range(2):
        for col in range(4):
            idx = row * 4 + col
            u0, u1 = col * 0.25 + 0.02, (col + 1) * 0.25 - 0.02
            v0, v1 = 0.52 + row * 0.23 + 0.015, 0.52 + (row + 1) * 0.23 - 0.015
            m = (u >= u0) & (u <= u1) & (v >= v0) & (v <= v1)
            lu = (u - u0) / max(1e-4, u1 - u0)
            lv = (v - v0) / max(1e-4, v1 - v0)
            bri, hx = lit_states[idx]
            falloff = 0.58 + 0.42 * np.clip(1.0 - np.abs(lu - 0.5) * 1.4, 0.0, 1.0) * (0.55 + 0.45 * (1.0 - lv))
            slat = 1.0 - (0.36 * ((np.sin(lv * 48.0) > 0.22) & (lv > 0.34)))
            grad = np.clip(lv[m, None], 0.0, 1.0)
            band = (0.92 + 0.14 * np.exp(-np.square((lu[m, None] - 0.35) / 0.24))) * (0.94 + 0.06 * slat[m, None])
            glass_day = np.clip((sky_lo[None, :] * (1.0 - grad) + sky_hi[None, :] * grad) * band, 0.10, 0.62)
            diff[m] = glass_day
            if bri > 0.0:
                em[m] = np.clip(hex_rgb_srgb(hx)[None, :] * (bri * falloff[m, None] * slat[m, None]), 0.0, 1.0)
            mull = m & ((np.abs(lu - 0.5) < 0.032) | (np.abs(lv - 0.52) < 0.024))
            diff[mull] = hex_rgb_srgb("#1d2228")
            em[mull] = 0.0

    # Bottom-left: glossy frosted milk-glass globe sconce & porthole glow disc.
    s_mask = (u <= 0.48) & (v <= 0.48)
    rd = np.sqrt(np.square((u - 0.24) / 0.22) + np.square((v - 0.24) / 0.22))
    g_fall = np.clip(1.0 - np.square(rd) * 0.40, 0.30, 1.0)
    diff[s_mask] = np.clip(hex_rgb_srgb("#f2ead8")[None, :] * g_fall[s_mask, None], 0.24, 0.94)
    em[s_mask] = np.clip(hex_rgb_srgb("#ffd892")[None, :] * g_fall[s_mask, None], 0.0, 1.0)

    # Bottom-right: warm lobby ceiling pendant, cove strips, alabaster columns & table lamp glow.
    l_mask = (u >= 0.52) & (v <= 0.48)
    diff[l_mask] = hex_rgb_srgb("#f7dfb0")
    em[l_mask] = hex_rgb_srgb("#ffc978")

    arm = np.stack((np.full((sz, sz), 0.96), np.full((sz, sz), 0.09), np.full((sz, sz), 0.08)), -1).astype(np.float32)
    arm[s_mask, 1] = 0.24
    arm[s_mask, 2] = 0.0
    nor = np.full((sz, sz, 3), [0.5, 0.5, 1.0], np.float32)
    mat = _make_packed_arm_mat("apt_window_glow_pbr", diff, arm, nor, nor_str=0.20, arm_dim=128, metallic_guard=1.0, ext="CLIP")
    em_img = pack_jpeg_image("apt_window_glow_em", em, "sRGB", quality=86)
    _wire_emission(mat, em_img, strength=0.0)
    return mat
