"""Blender 5.3 builder for Art Deco Vice Coast kiosk ATM (hotel_atm.glb)."""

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

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, soften_vcol
from lib.blender_utils import (
    REPO_ROOT,
    apply_bevel_and_weighted_normals,
    apply_box_uv,
    bake_ao_cavity_height_vcol,
    clear_scene,
    drop_unused_images,
    export_glb,
    export_lod1_glb,
    reground_z0,
    tri_count,
    world_bounds,
)
from lib.texture_utils import height_to_normal, hex_rgb_srgb, pack_rgb_png, tileable_fbm

MAX_TRIS = 1600

_ATM_GLYPHS: dict[str, list[tuple[float, float, float, float]]] = {
    "A": [(0.08, 0.98, 0.50, 0.02), (0.92, 0.98, 0.50, 0.02), (0.24, 0.64, 0.76, 0.64)],
    "T": [(0.06, 0.02, 0.94, 0.02), (0.50, 0.02, 0.50, 0.98)],
    "M": [(0.08, 0.98, 0.08, 0.02), (0.92, 0.98, 0.92, 0.02), (0.08, 0.02, 0.50, 0.62), (0.92, 0.02, 0.50, 0.62)],
    "V": [(0.10, 0.02, 0.50, 0.98), (0.90, 0.02, 0.50, 0.98)],
    "I": [(0.50, 0.02, 0.50, 0.98)],
    "C": [(0.86, 0.14, 0.56, 0.02), (0.56, 0.02, 0.24, 0.14), (0.24, 0.14, 0.16, 0.50), (0.16, 0.50, 0.24, 0.86), (0.24, 0.86, 0.56, 0.98), (0.56, 0.98, 0.86, 0.86)],
    "E": [(0.16, 0.02, 0.16, 0.98), (0.16, 0.02, 0.86, 0.02), (0.16, 0.50, 0.72, 0.50), (0.16, 0.98, 0.86, 0.98)],
    "B": [(0.16, 0.02, 0.16, 0.98), (0.16, 0.02, 0.72, 0.02), (0.72, 0.02, 0.84, 0.24), (0.84, 0.24, 0.72, 0.48), (0.16, 0.48, 0.74, 0.48), (0.74, 0.48, 0.88, 0.74), (0.88, 0.74, 0.74, 0.98), (0.16, 0.98, 0.74, 0.98)],
    "N": [(0.16, 0.98, 0.16, 0.02), (0.84, 0.98, 0.84, 0.02), (0.16, 0.02, 0.84, 0.98)],
    "K": [(0.16, 0.02, 0.16, 0.98), (0.84, 0.02, 0.18, 0.52), (0.34, 0.40, 0.86, 0.98)],
}


def _text_sdf(h: int, w: int, text: str, x0: float, y0: float, ch: float, cw: float, gap: float) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.full((h, w), 1e9, np.float32)
    cx = x0
    for s in text:
        if s == " ":
            cx += cw * 0.48
            continue
        for ax, ay, bx, by in _ATM_GLYPHS.get(s, ()):
            px0, py0 = cx + ax * cw, y0 + ay * ch
            dx, dy = (bx - ax) * cw, (by - ay) * ch
            t = np.clip(((xx - px0) * dx + (yy - py0) * dy) / max(1e-6, dx * dx + dy * dy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (px0 + t * dx), yy - (py0 + t * dy)))
        cx += cw + gap
    return dist


def _wire_emission(mat: bpy.types.Material, img: bpy.types.Image, strength: float, ext: str = "CLIP") -> None:
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tc = next(n for n in nt.nodes if n.type == "TEX_COORD")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = ext
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = strength


def _build_body_atlas_mat() -> bpy.types.Material:
    """512x512 3-band atlas: terrazzo plinth (top), seafoam teal cabinet (mid), dark slate chassis (bot)."""
    sz = 512
    bh = sz // 3 + 1
    diff = np.empty((sz, sz, 3), np.float32)
    arm = np.empty((sz, sz, 3), np.float32)
    nor_h = np.zeros((sz, sz), np.float32)
    fbm = tileable_fbm(sz, sz, 8, 8, 3, 47)

    # Row 0..170 (UV v in 0.67..1.0): Warm terrazzo plinth (#b8b2a6 + terracotta/ivory/teal aggregate chips)
    t_h = 172
    t_bg = np.broadcast_to(hex_rgb_srgb("#c4b6a4"), (t_h, sz, 3)).copy()
    t_bg *= 0.94 + fbm[:t_h, :, None] * 0.12
    rng = np.random.default_rng(19)
    chip_cols = [hex_rgb_srgb(h) for h in ("#bc6242", "#e4d8c4", "#5c9288", "#745e4a", "#cf8268")]
    yy, xx = np.mgrid[0:t_h, 0:sz].astype(np.float32)
    for _ in range(460):
        cx, cy = float(rng.uniform(0, sz)), float(rng.uniform(0, t_h))
        rx, ry = float(rng.uniform(3.0, 8.0)), float(rng.uniform(2.5, 6.5))
        m = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2 < 1.0
        t_bg[m] = chip_cols[int(rng.integers(0, len(chip_cols)))]
    diff[:t_h] = clamp_dielectric_srgb(t_bg)
    arm[:t_h] = np.stack((np.full((t_h, sz), 0.90, np.float32), np.clip(0.56 + fbm[:t_h] * 0.10, 0.44, 0.68), np.zeros((t_h, sz), np.float32)), axis=-1)
    nor_h[:t_h] = fbm[:t_h] * 0.35

    # Row 172..342 (UV v in 0.33..0.67): Seafoam teal Art Deco enameled cabinet
    c0, c1 = 172, 342
    ch = c1 - c0
    teal_base = hex_rgb_srgb("#469089")[None, None, :] * (0.94 + fbm[c0:c1, :, None] * 0.12)
    flute = np.sin(np.linspace(0.0, math.tau * 24.0, sz, dtype=np.float32))[None, :] * 0.022
    diff[c0:c1] = clamp_dielectric_srgb(teal_base + flute[:, :, None] * 0.45)
    arm[c0:c1] = np.stack((np.clip(0.86 + flute * 1.2 + fbm[c0:c1] * 0.10, 0.72, 1.0), np.clip(0.42 + fbm[c0:c1] * 0.08, 0.34, 0.54), np.full((ch, sz), 0.18, np.float32)), axis=-1)
    nor_h[c0:c1] = flute * 0.8 + fbm[c0:c1] * 0.2

    # Row 342..512 (UV v in 0.0..0.33): Dark slate-steel chassis (#384452)
    dh = sz - c1
    diff[c1:] = clamp_dielectric_srgb(hex_rgb_srgb("#384452")[None, None, :] * (0.94 + fbm[c1:, :, None] * 0.12))
    arm[c1:] = np.stack((np.clip(0.82 + fbm[c1:] * 0.16, 0.68, 1.0), np.clip(0.44 + fbm[c1:] * 0.08, 0.34, 0.54), np.full((dh, sz), 0.42, np.float32)), axis=-1)
    nor_h[c1:] = fbm[c1:] * 0.25

    nor = clamp_nor_gl(height_to_normal(nor_h, strength=1.2), min_z=0.76)
    return make_arm_pbr_mat(
        "mat_atm_body",
        pack_rgb_png("atm_body_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("atm_body_arm", arm[::2, ::2], "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("atm_body_nor_gl", nor[::2, ::2], "Non-Color", flip_y=False, verify=True),
        normal_strength=0.52,
        ext="CLIP",
        metallic_guard=1.0,
        zero_emission=True,
    )


def _build_brass_mat() -> bpy.types.Material:
    sz = 256
    mac = tileable_fbm(sz, sz, 6, 6, 3, 71)
    brush = tileable_fbm(sz, sz, 4, 48, 2, 131)
    diff = clamp_dielectric_srgb(hex_rgb_srgb("#c8a664")[None, None, :] * (0.94 + mac[:, :, None] * 0.08 + brush[:, :, None] * 0.06))
    ao = np.clip(0.86 + (mac + 0.5) * 0.14, 0.78, 1.0)
    rough = np.clip(0.24 + mac * 0.06 + brush * 0.04, 0.18, 0.34)
    arm = np.stack((ao, rough, np.full_like(rough, 0.90)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(brush * 0.45 + mac * 0.12, 0.85), min_z=0.80)
    return make_arm_pbr_mat(
        "mat_atm_trim",
        pack_rgb_png("atm_brass_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("atm_brass_arm", arm, "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("atm_brass_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.38,
        metallic_guard=1.0,
        zero_emission=True,
    )


def _build_header_mat() -> bpy.types.Material:
    """512x128 crisp brushed-brass 'ATM' Art Deco crown header plaque."""
    h, w = 128, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    brush = tileable_fbm(h, w, 4, 32, 2, 213)
    bg = np.broadcast_to(hex_rgb_srgb("#182830"), (h, w, 3)).copy()
    brass = hex_rgb_srgb("#d0ae6a") * (0.94 + brush[:, :, None] * 0.08)
    cream = hex_rgb_srgb("#ebe2cf")

    # Double brass Art Deco border frame + side chevrons
    border = (xx < 12) | (xx > w - 13) | (yy < 10) | (yy > h - 11)
    inner = ((np.abs(xx - 24) < 3) | (np.abs(xx - (w - 25)) < 3) | (np.abs(yy - 20) < 3) | (np.abs(yy - (h - 21)) < 3)) & (xx >= 22) & (xx <= w - 23) & (yy >= 18) & (yy <= h - 19)
    bg[border | inner] = brass[border | inner]
    for cx_b in (74.0, w - 74.0):
        for dy_b in (-22.0, 0.0, 22.0):
            bar = (np.abs(yy - (h * 0.5 + dy_b)) < 5.0) & (np.abs(xx - cx_b) < 34.0)
            bg[bar] = brass[bar]

    d_atm = _text_sdf(h, w, "ATM", 140.0, 26.0, 76.0, 62.0, 24.0)
    bg[d_atm < 8.5] = cream
    bg[(d_atm >= 8.5) & (d_atm < 11.5)] = hex_rgb_srgb("#111e24")

    diff = clamp_dielectric_srgb(bg)
    arm = np.stack((np.full((h, w), 0.94, np.float32), np.where(border | inner, 0.24, 0.40).astype(np.float32), np.where(border | inner, 0.88, 0.12).astype(np.float32)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(np.clip(8.5 - d_atm, 0.0, 4.0) * 0.25 + brush * 0.1, 1.0), min_z=0.84)
    return make_arm_pbr_mat(
        "mat_atm_header",
        pack_rgb_png("atm_header_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("atm_header_arm", arm, "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("atm_header_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.35,
        ext="CLIP",
        metallic_guard=1.0,
        zero_emission=True,
    )


def _build_screen_mat() -> bpy.types.Material:
    """256x256 deep midnight-cyan (#062830) screen w/ vivid #24f5e8 banking UI graphics."""
    sz = 256
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    u, v = xx / (sz - 1.0), yy / (sz - 1.0)
    rad = np.hypot((u - 0.5) * 1.4, (v - 0.5) * 1.4)
    bg = hex_rgb_srgb("#042632")[None, None, :] * (0.90 + 0.30 * np.exp(-rad * rad * 2.2))[:, :, None]
    emit = hex_rgb_srgb("#005a68")[None, None, :] * (0.35 * np.exp(-rad * rad * 1.8))[:, :, None]
    cyan = hex_rgb_srgb("#00f2e6")
    ice = hex_rgb_srgb("#9cfff8")

    # Crisp glowing frame & header bar
    frame = (u < 0.06) | (u > 0.94) | (v < 0.07) | (v > 0.93)
    bg[frame], emit[frame] = hex_rgb_srgb("#061a24"), 0.0
    in_b = ((np.abs(u - 0.08) < 0.018) | (np.abs(u - 0.92) < 0.018) | (np.abs(v - 0.10) < 0.020) | (np.abs(v - 0.90) < 0.020)) & (u > 0.07) & (u < 0.93) & (v > 0.09) & (v < 0.91)
    bg[in_b], emit[in_b] = cyan, cyan * 0.90

    hdr = (v > 0.13) & (v < 0.25) & (u > 0.11) & (u < 0.89)
    bg[hdr], emit[hdr] = hex_rgb_srgb("#084c5c"), hex_rgb_srgb("#009ca8") * 0.45
    dt = _text_sdf(sz, sz, "VICE BANK", 42.0, 38.0, 20.0, 14.0, 5.5)
    bg[dt < 2.3], emit[dt < 2.3] = ice, ice * 0.88

    # Central glowing balance card + 4 side menu buttons
    card = (u > 0.29) & (u < 0.71) & (v > 0.34) & (v < 0.72)
    bg[card], emit[card] = hex_rgb_srgb("#084454"), hex_rgb_srgb("#008a98") * 0.36
    for by in (0.34, 0.47, 0.60, 0.73):
        for bx0, bx1 in ((0.11, 0.24), (0.76, 0.89)):
            bm_m = (u > bx0) & (u < bx1) & (v > by) & (v < by + 0.085)
            bg[bm_m], emit[bm_m] = cyan, cyan * 0.88
    for wy, wl in ((0.44, 0.28), (0.54, 0.20), (0.63, 0.24)):
        bar = (v > wy) & (v < wy + 0.045) & (u > 0.36) & (u < 0.36 + wl)
        bg[bar], emit[bar] = ice, ice * 0.85
    scan = 0.94 + 0.06 * np.sin(yy * 1.6)
    bg *= scan[:, :, None]
    emit *= scan[:, :, None]

    # Matte roughness (0.85) kills warm orange sunset glare; keep low emissiveStrength (1.25) so AgX preserves pure cyan!
    rough = np.full((sz, sz), 0.85, np.float32)
    diff_img = pack_rgb_png("atm_screen_diff", np.clip(bg, 0.0, 230.0 / 255.0), "sRGB", flip_y=False, verify=True)
    emit_img = pack_rgb_png("atm_screen_emit", np.clip(emit, 0.0, 1.0), "sRGB", flip_y=False, verify=True)
    arm_img = pack_rgb_png("atm_screen_arm", np.stack((np.full((sz, sz), 0.96, np.float32), rough, np.zeros((sz, sz), np.float32)), -1), "Non-Color", flip_y=False, verify=True)
    nor_h = 0.18 * np.sin(yy * 1.4) + 0.15 * tileable_fbm(sz, sz, 8, 8, 2, 89)
    nor_img = pack_rgb_png("atm_screen_nor_gl", clamp_nor_gl(height_to_normal(nor_h, 0.7), min_z=0.86), "Non-Color", flip_y=False, verify=True)
    mat = make_arm_pbr_mat("mat_atm_screen", diff_img, arm_img, nor_img, 0.05, ext="CLIP", double_sided=False, metallic_guard=0.0)
    mat.use_backface_culling = True
    _wire_emission(mat, emit_img, 1.25, ext="CLIP")
    return mat


def _add_box_band(bm: bmesh.types.BMesh, uv_layer, center, size, mat_idx: int, v_band: tuple[float, float] | None = None, rot=None) -> list[bmesh.types.BMFace]:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4)) @ mathutils.Matrix.Diagonal((*size, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vs = set(res["verts"])
    faces = [f for f in {f for v in vs for f in v.link_faces} if all(v in vs for v in f.verts)]
    for f in faces:
        f.material_index = mat_idx
        f.smooth = False
        if v_band is not None:
            v0, v1 = v_band
            nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
            for lp in f.loops:
                co = lp.vert.co
                u_val = (co.y if nx >= ny and nx >= nz else co.x) * 0.9 + 0.5
                t_val = (co.z - (center[2] - size[2] * 0.5)) / max(1e-4, size[2]) if max(nx, ny) >= nz else (co.y - (center[1] - size[1] * 0.5)) / max(1e-4, size[1])
                lp[uv_layer].uv = (max(0.02, min(0.98, u_val)), v0 + (v1 - v0) * max(0.02, min(0.98, t_val)))
    return faces


def _build_body(body_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    terrazzo, teal, slate = (0.68, 0.98), (0.35, 0.65), (0.02, 0.31)

    # Terrazzo plinth (Z=0.00..0.34, widthX=0.84, lengthZ=1.00)
    _add_box_band(bm, uv, (0.0, 0.0, 0.145), (0.84, 1.00, 0.29), 0, terrazzo)
    _add_box_band(bm, uv, (0.0, 0.0, 0.315), (0.78, 0.94, 0.05), 0, terrazzo)

    # Main seafoam-teal cabinet built around deep front (+X) recessed alcove
    # Rear solid core (X in [-0.36, +0.08])
    _add_box_band(bm, uv, (-0.14, 0.0, 1.09), (0.44, 0.88, 1.50), 0, teal)
    # Front left/right side cheeks flanking alcove (Y in [-0.44, -0.26] & [+0.26, +0.44])
    for sy in (-0.35, 0.35):
        _add_box_band(bm, uv, (0.21, sy, 1.09), (0.26, 0.18, 1.50), 0, teal)
    # Lower front apron & upper front spandrel around alcove
    _add_box_band(bm, uv, (0.21, 0.0, 0.50), (0.26, 0.52, 0.32), 0, teal)
    _add_box_band(bm, uv, (0.21, 0.0, 1.75), (0.26, 0.52, 0.18), 0, teal)

    # Recessed alcove dark slate chassis lining + angled screen mount + keypad deck + slots
    _add_box_band(bm, uv, (0.11, 0.0, 1.16), (0.06, 0.52, 1.00), 0, slate)
    tilt_scr = mathutils.Matrix.Rotation(math.radians(-10.0), 4, "Y")
    _add_box_band(bm, uv, (0.16, 0.0, 1.36), (0.07, 0.42, 0.38), 0, slate, tilt_scr)
    # Sloped keypad shelf + key block array
    tilt_pad = mathutils.Matrix.Rotation(math.radians(28.0), 4, "Y")
    _add_box_band(bm, uv, (0.22, 0.0, 0.99), (0.18, 0.46, 0.09), 0, slate, tilt_pad)
    for ky in (-0.07, -0.025, 0.02, 0.065):
        for kx in (-0.03, 0.015):
            _add_box_band(bm, uv, (0.23 + kx * 0.85, ky, 1.045 - kx * 0.45), (0.028, 0.032, 0.018), 0, terrazzo, tilt_pad)
    # Card reader bezel (+Y) & cash dispenser lip (lower)
    _add_box_band(bm, uv, (0.18, 0.15, 1.11), (0.09, 0.10, 0.07), 0, slate)
    _add_box_band(bm, uv, (0.18, 0.0, 0.80), (0.10, 0.34, 0.14), 0, slate)
    _add_box_band(bm, uv, (0.22, 0.0, 0.81), (0.03, 0.28, 0.05), 0, terrazzo)

    # Stepped teal Art Deco crown fan panels protruding cleanly inside brass borders
    for sy, h_f, w_f in ((0.0, 0.31, 0.15), (-0.17, 0.22, 0.11), (0.17, 0.22, 0.11), (-0.31, 0.12, 0.09), (0.31, 0.12, 0.09)):
        _add_box_band(bm, uv, (-0.02, sy, 2.02 + h_f * 0.5), (0.26, w_f, h_f), 0, teal)
    # Rear Art Deco recessed teal panel inside brass rear frame
    _add_box_band(bm, uv, (-0.372, 0.0, 1.08), (0.024, 0.48, 1.02), 0, teal)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("atm_body")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("atm_body", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(body_mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=72)
    bake_ao_cavity_height_vcol(obj, samples=10, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=0.72, ao_blend=0.38, curv_blend=0.25, height_floor=0.45)
    return obj


def _build_trim(brass_mat: bpy.types.Material, header_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()

    # Lower wrap-around stepped brass plinth collar
    _add_box_band(bm, uv, (-0.01, 0.0, 0.355), (0.76, 0.92, 0.036), 0)
    # 4 vertical stepped Art Deco corner pilasters (3 ribs wrapping corners)
    for sx in (-0.36, 0.34):
        for sy in (-0.44, 0.44):
            _add_box_band(bm, uv, (sx, sy, 1.09), (0.068, 0.072, 1.48), 0)
            _add_box_band(bm, uv, (sx + (0.02 if sx > 0 else -0.02), sy + (0.015 if sy > 0 else -0.015), 1.09), (0.036, 0.042, 1.44), 0)

    # Recessed alcove brass surround frame on +X face
    _add_box_band(bm, uv, (0.345, 0.0, 1.665), (0.045, 0.59, 0.042), 0)
    _add_box_band(bm, uv, (0.345, 0.0, 0.655), (0.045, 0.59, 0.042), 0)
    for sy in (-0.275, 0.275):
        _add_box_band(bm, uv, (0.345, sy, 1.16), (0.045, 0.042, 1.04), 0)

    # Art Deco chevron/sunburst medallions above and below alcove
    for cz, sgn in ((1.74, 1.0), (0.58, -1.0)):
        for ang_d, lng in ((-42.0, 0.095), (-18.0, 0.115), (0.0, 0.125), (18.0, 0.115), (42.0, 0.095)):
            rot = mathutils.Matrix.Rotation(math.radians(ang_d * sgn), 4, "X")
            _add_box_band(bm, uv, (0.352, 0.0, cz + sgn * 0.015), (0.022, 0.018, lng), 0, rot=rot)

    # Wide stepped Art Deco cornice entablature (all 4 sides)
    _add_box_band(bm, uv, (-0.01, 0.0, 1.845), (0.76, 0.94, 0.036), 0)
    _add_box_band(bm, uv, (-0.01, 0.0, 1.925), (0.74, 0.92, 0.125), 0)
    _add_box_band(bm, uv, (-0.01, 0.0, 2.005), (0.79, 0.97, 0.042), 0)

    # Brass stepped crown fin borders (center tallest reaching Z = 2.38 exact)
    for sy, h_f, w_f in ((0.0, 0.36, 0.21), (-0.17, 0.27, 0.16), (0.17, 0.27, 0.16), (-0.31, 0.16, 0.14), (0.31, 0.16, 0.14)):
        _add_box_band(bm, uv, (-0.02, sy, 2.02 + h_f * 0.5), (0.22, w_f, h_f), 0)

    # Rear service door trim frame (teal inset protrudes cleanly through center!)
    _add_box_band(bm, uv, (-0.365, 0.0, 1.08), (0.020, 0.56, 1.12), 0)

    apply_box_uv(bm, scale=0.85)

    # Dedicated +X East 'ATM' header plaque with exact UVs (mat_idx=1)
    x_h, hy, z0, z1 = 0.368, 0.34, 1.868, 1.982
    fh = bm.faces.new((
        bm.verts.new((x_h, -hy, z0)),
        bm.verts.new((x_h, hy, z0)),
        bm.verts.new((x_h, hy, z1)),
        bm.verts.new((x_h, -hy, z1)),
    ))
    fh.material_index = 1
    fh.smooth = False
    for lp, uv_c in zip(fh.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        lp[uv].uv = uv_c

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("atm_trim")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("atm_trim", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(brass_mat)
    obj.data.materials.append(header_mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=75)
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=0.45)
    soften_vcol(obj, ao_floor=0.74, ao_blend=0.35, curv_blend=0.25, height_floor=0.45)
    return obj


def _build_screen(screen_mat: bpy.types.Material) -> bpy.types.Object:
    """Single-sided +X East glowing banking UI screen quad tilted cleanly in alcove bezel."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    tilt = mathutils.Matrix.Rotation(math.radians(-10.0), 4, "Y")
    ctr = mathutils.Vector((0.200, 0.0, 1.36))
    hw, hh = 0.175, 0.155
    pts = [
        ctr + (tilt @ mathutils.Vector((0.0, -hw, -hh))),
        ctr + (tilt @ mathutils.Vector((0.0, hw, -hh))),
        ctr + (tilt @ mathutils.Vector((0.0, hw, hh))),
        ctr + (tilt @ mathutils.Vector((0.0, -hw, hh))),
    ]
    f = bm.faces.new([bm.verts.new(p) for p in pts])
    f.smooth = False
    for lp, uv_c in zip(f.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        lp[uv].uv = uv_c
    me = bpy.data.meshes.new("atm_screen")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("atm_screen", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(screen_mat)
    return obj


def build_hotel_atm(out_dir: str) -> None:
    """Build and export ``hotel_atm.glb`` and ``hotel_atm_lod1.glb``."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    body = _build_body(_build_body_atlas_mat())
    trim = _build_trim(_build_brass_mat(), _build_header_mat())
    screen = _build_screen(_build_screen_mat())
    objs = [body, trim, screen]
    reground_z0(objs)
    total_tris = sum(tri_count(o) for o in objs)
    assert total_tris <= MAX_TRIS, f"hotel_atm tris={total_tris} > {MAX_TRIS}"
    drop_unused_images()
    out_path = os.path.join(out_dir, "hotel_atm.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    export_lod1_glb(out_path, ratio=0.40, min_tris=80)
    bmin, bmax = world_bounds(objs)
    print(
        f"HOTEL_ATM | tris={total_tris} (body={tri_count(body)}, trim={tri_count(trim)}, screen={tri_count(screen)}) | "
        f"mats={len(bpy.data.materials)} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | "
        f"minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build hotel_atm.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_hotel_atm(os.path.abspath(_parse_args().out_dir))
