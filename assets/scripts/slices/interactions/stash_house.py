"""Blender 5.3 builder for the enterable Vice Coast Art Deco Stash House (stash_house.glb).

Footprint: walls X in [-2.30, +2.30] (4.6 m), Y in [-2.50, +2.50] (5.0 m), Z in [0.00, 3.58] (crown).
East (+X) doorway: Y in [-0.70, +0.70] (1.40 m) x Z in [0.00, 2.25] (2.25 m), exact 1:1 collider parity.
Windows (recessed dark Fresnel glass, lockup_glass): East (+X), South (-Y), North (+Y).
Exports 6 meshes / 6 materials: lockup_{walls,floor,trim,glass,sign,lamp_bulb}.
"""

from __future__ import annotations

import argparse
import os
import sys

import bmesh
import bpy
import mathutils
import numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)
_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

from lib.blender_utils import (
    SOURCES_DIR, TEX_DIR, apply_bevel_and_weighted_normals, apply_box_uv,
    bake_ao_cavity_height_vcol, clear_scene, decimate_object, drop_unused_images, export_glb,
    hex_to_linear, reground_z0, tri_count,
)
from lib.arm_materials import soften_vcol
from lib.pbr_materials import ensure_node_tree, make_emissive_mat, make_tinted_glass_mat, wire_gltf_occlusion
from lib.texture_utils import hex_rgb_srgb, load_image_np, pack_rgb_png
from slices.interactions.stash_house_parts import (
    CEIL_Z, DOOR_H, DOOR_HY, FLOOR_Z, HALF_X, HALF_Y, IN_X,
    LAMP_BULB_RADIUS, LAMP_RIM_Z, LAMP_XY, PARAPET_Z, ROOF_TOP_Z, WALL_T,
    WIN_E_Y0, WIN_E_Y1, WIN_E_Z0, WIN_E_Z1,
    WIN_N_X0, WIN_N_X1, WIN_S_X0, WIN_S_X1, WIN_Z0, WIN_Z1,
    add_canopy_and_rooftop, add_facade_art_deco, add_interior_ammo_rack,
    add_interior_pendant_shade, add_trim_box, add_west_utilities, add_window_frame_x,
    add_window_frame_y, bmesh_bev_box, new_mesh_obj,
)

_SDF_GLYPHS: dict[str, tuple[tuple[float, float, float, float], ...]] = {
    "V": ((0.06, 0.05, 0.50, 0.95), (0.94, 0.05, 0.50, 0.95)),
    "I": ((0.22, 0.05, 0.78, 0.05), (0.50, 0.05, 0.50, 0.95), (0.22, 0.95, 0.78, 0.95)),
    "C": ((0.88, 0.14, 0.24, 0.05), (0.24, 0.05, 0.10, 0.50), (0.10, 0.50, 0.24, 0.95), (0.24, 0.95, 0.88, 0.86)),
    "E": ((0.14, 0.05, 0.14, 0.95), (0.14, 0.05, 0.88, 0.05), (0.14, 0.50, 0.74, 0.50), (0.14, 0.95, 0.88, 0.95)),
    "L": ((0.16, 0.05, 0.16, 0.95), (0.16, 0.95, 0.88, 0.95)),
    "O": ((0.50, 0.05, 0.12, 0.22), (0.12, 0.22, 0.12, 0.78), (0.12, 0.78, 0.50, 0.95),
          (0.50, 0.95, 0.88, 0.78), (0.88, 0.78, 0.88, 0.22), (0.88, 0.22, 0.50, 0.05)),
    "K": ((0.16, 0.05, 0.16, 0.95), (0.86, 0.05, 0.18, 0.52), (0.34, 0.44, 0.88, 0.95)),
    "U": ((0.14, 0.05, 0.14, 0.74), (0.14, 0.74, 0.50, 0.95), (0.50, 0.95, 0.86, 0.74), (0.86, 0.74, 0.86, 0.05)),
    "P": ((0.16, 0.05, 0.16, 0.95), (0.16, 0.05, 0.76, 0.05), (0.76, 0.05, 0.88, 0.28),
          (0.88, 0.28, 0.76, 0.50), (0.76, 0.50, 0.16, 0.50)),
    "0": ((0.50, 0.05, 0.14, 0.22), (0.14, 0.22, 0.14, 0.78), (0.14, 0.78, 0.50, 0.95),
          (0.50, 0.95, 0.86, 0.78), (0.86, 0.78, 0.86, 0.22), (0.86, 0.22, 0.50, 0.05),
          (0.20, 0.78, 0.80, 0.22)),
    "4": ((0.72, 0.95, 0.72, 0.05), (0.72, 0.05, 0.10, 0.64), (0.10, 0.64, 0.92, 0.64)),
    " ": (),
}


def _make_tex_mat(
    name: str, diff_img, arm_img, nor_img=None, normal_strength: float = 0.9,
    em_img=None, em_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    d_n = nt.nodes.new("ShaderNodeTexImage")
    a_n = nt.nodes.new("ShaderNodeTexImage")
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    d_n.image, a_n.image = diff_img, arm_img
    nt.links.new(tc.outputs["UV"], d_n.inputs["Vector"])
    nt.links.new(d_n.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tc.outputs["UV"], a_n.inputs["Vector"])
    nt.links.new(a_n.outputs["Color"], sep.inputs["Color"])
    wire_gltf_occlusion(nt, sep.outputs["Red"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    if nor_img is not None:
        n_n = nt.nodes.new("ShaderNodeTexImage")
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        n_n.image = nor_img
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(tc.outputs["UV"], n_n.inputs["Vector"])
        nt.links.new(n_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if em_img is not None and em_strength > 0.0:
        e_n = nt.nodes.new("ShaderNodeTexImage")
        e_n.image = em_img
        nt.links.new(tc.outputs["UV"], e_n.inputs["Vector"])
        nt.links.new(e_n.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = em_strength
    return mat


def _load_pbr_set(folder: str, prefix: str, nor_ext: str = "png", dim: int = 512):
    d_name = f"{prefix}_diffuse_1k.jpg" if nor_ext == "png" else f"{prefix}_diff_1k.jpg"
    return (
        load_image_np(os.path.join(folder, d_name), "Non-Color", dim),
        load_image_np(os.path.join(folder, f"{prefix}_arm_1k.jpg"), "Non-Color", dim),
        load_image_np(os.path.join(folder, f"{prefix}_nor_gl_1k.{nor_ext}"), "Non-Color", dim),
    )


def _pad_bleed(arr: np.ndarray, pad: int = 6) -> np.ndarray:
    out = arr.copy()
    out[:pad, :], out[-pad:, :] = out[pad : pad + 1, :], out[-pad - 1 : -pad, :]
    out[:, :pad], out[:, -pad:] = out[:, pad : pad + 1], out[:, -pad - 1 : -pad]
    return out


def _clamp_nor(nor: np.ndarray) -> np.ndarray:
    out = np.clip(nor, 0.0, 1.0)
    out[:, :, 2] = np.maximum(out[:, :, 2], 0.55)
    return out


def _build_walls_material() -> bpy.types.Material:
    diff, arm, nor = _load_pbr_set(os.path.join(TEX_DIR, "painted_plaster_wall"), "painted_plaster_wall", "png", 512)
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    rel = np.clip((luma - float(luma.mean())) * 1.45, -0.14, 0.10)[:, :, None]
    tinted = np.clip(hex_rgb_srgb("#e0d3be")[None, None, :] * 0.94 + rel, 0.20, 0.89)
    arm_r = np.clip(0.86 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 1.2, 0.79, 0.92)
    arm_out = np.stack((np.clip(arm[:, :, 0], 0.55, 1.0), arm_r, np.zeros_like(luma)), axis=-1)
    return _make_tex_mat(
        "mat_lockup_walls",
        pack_rgb_png("lockup_walls_diff", tinted, "sRGB", flip_y=True, verify=True),
        pack_rgb_png("lockup_walls_arm", arm_out, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("lockup_walls_nor", _clamp_nor(nor), "Non-Color", flip_y=True, verify=True),
        0.95,
    )


def _make_concrete_pbr_maps(dim: int = 512) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    diff, arm, nor = _load_pbr_set(os.path.join(TEX_DIR, "concrete_floor_worn_02"), "concrete_floor_worn_02", "png", dim)
    luma = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    neutral = 0.55 * diff + 0.45 * np.repeat(luma[:, :, None], 3, axis=2)
    scale = hex_rgb_srgb("#a39c90")[None, None, :] / np.maximum(neutral.mean(axis=(0, 1), keepdims=True), 1e-4)
    tinted = np.clip(neutral * scale, 0.20, 0.86)
    arm_r = np.clip(0.84 + (arm[:, :, 1] - float(arm[:, :, 1].mean())) * 1.10, 0.74, 0.92)
    arm_out = np.stack((np.clip(arm[:, :, 0], 0.58, 1.0), arm_r, np.zeros_like(luma)), axis=-1)
    return tinted, arm_out, _clamp_nor(nor)


def _build_floor_material() -> bpy.types.Material:
    tinted, arm_out, nor = _make_concrete_pbr_maps(512)
    return _make_tex_mat(
        "mat_lockup_floor",
        pack_rgb_png("lockup_floor_diff", tinted, "sRGB", flip_y=True, verify=True),
        pack_rgb_png("lockup_floor_arm", arm_out, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("lockup_floor_nor", nor, "Non-Color", flip_y=True, verify=True),
        1.0,
    )


def _build_trim_atlas_material() -> bpy.types.Material:
    tile_dim = 256
    pad = 3
    c_d, c_a, c_n = _make_concrete_pbr_maps(tile_dim)
    m_d, m_a, m_n = _load_pbr_set(os.path.join(TEX_DIR, "rusty_painted_metal"), "rusty_painted_metal", "png", tile_dim)
    p_d, p_a, p_n = _load_pbr_set(os.path.join(TEX_DIR, "painted_plaster_wall"), "painted_plaster_wall", "png", tile_dim)

    mluma = 0.2126 * m_d[:, :, 0] + 0.7152 * m_d[:, :, 1] + 0.0722 * m_d[:, :, 2]
    mrel = np.clip((mluma - float(mluma.mean())) * 0.50, -0.09, 0.11)[:, :, None]
    steel_d = _pad_bleed(np.clip(hex_rgb_srgb("#323c47")[None, None, :] + mrel, 0.16, 0.54), pad)
    steel_r = np.clip(0.49 + (m_a[:, :, 1] - float(m_a[:, :, 1].mean())) * 0.55, 0.42, 0.56)
    steel_m = np.clip(0.25 - (steel_r - 0.49) * 0.9, 0.18, 0.32)
    steel_a = _pad_bleed(np.stack((np.clip(m_a[:, :, 0], 0.58, 1.0), steel_r, steel_m), axis=-1), pad)

    pluma = 0.2126 * p_d[:, :, 0] + 0.7152 * p_d[:, :, 1] + 0.0722 * p_d[:, :, 2]
    prel = np.clip((pluma - float(pluma.mean())) * 1.05, -0.08, 0.08)[:, :, None]
    coral_d = _pad_bleed(np.clip(hex_rgb_srgb("#d47e6a")[None, None, :] + prel, 0.18, 0.89), pad)
    coral_a = _pad_bleed(np.stack((np.clip(p_a[:, :, 0], 0.65, 1.0), np.clip(0.38 + prel[:, :, 0] * 0.55, 0.31, 0.46), np.full_like(pluma, 0.06)), axis=-1), pad)

    br_d, br_a, br_n = np.empty((tile_dim, tile_dim, 3), np.float32), np.empty((tile_dim, tile_dim, 3), np.float32), _pad_bleed(p_n, pad).copy()
    teal_d = np.clip(hex_rgb_srgb("#2f8a88")[None, None, :] + prel, 0.16, 0.86)
    teal_a = np.stack((np.clip(p_a[:, :, 0], 0.65, 1.0), np.clip(0.38 + prel[:, :, 0] * 0.55, 0.31, 0.46), np.full_like(pluma, 0.06)), axis=-1)
    slate_d = np.clip(hex_rgb_srgb("#2d3640")[None, None, :] + mrel * 0.70, 0.16, 0.48)
    slate_a = np.stack((np.clip(m_a[:, :, 0], 0.60, 1.0), np.clip(0.42 + prel[:, :, 0] * 0.45, 0.35, 0.50), np.full_like(pluma, 0.28)), axis=-1)
    c1, c2 = 128, 205
    br_d[:, :c1], br_a[:, :c1] = teal_d[:, :c1], teal_a[:, :c1]
    br_d[:, c1:c2], br_a[:, c1:c2], br_n[:, c1:c2] = slate_d[:, : c2 - c1], slate_a[:, : c2 - c1], _pad_bleed(m_n, pad)[:, : c2 - c1]
    br_d[:, c2:], br_a[:, c2:], br_n[:, c2:] = hex_rgb_srgb("#dad2c0"), (0.96, 0.58, 0.0), (0.5, 0.5, 1.0)

    at_dim = tile_dim * 2
    d_at, a_at = np.zeros((at_dim, at_dim, 3), np.float32), np.zeros((at_dim, at_dim, 3), np.float32)
    n_at = np.full((at_dim, at_dim, 3), (0.5, 0.5, 1.0), np.float32)
    d_at[tile_dim:, :tile_dim], a_at[tile_dim:, :tile_dim], n_at[tile_dim:, :tile_dim] = _pad_bleed(c_d, pad), _pad_bleed(c_a, pad), _pad_bleed(c_n, pad)
    d_at[tile_dim:, tile_dim:], a_at[tile_dim:, tile_dim:], n_at[tile_dim:, tile_dim:] = steel_d, steel_a, _pad_bleed(m_n, pad)
    d_at[:tile_dim, :tile_dim], a_at[:tile_dim, :tile_dim], n_at[:tile_dim, :tile_dim] = coral_d, coral_a, _pad_bleed(p_n, pad)
    d_at[:tile_dim, tile_dim:], a_at[:tile_dim, tile_dim:], n_at[:tile_dim, tile_dim:] = br_d, br_a, br_n
    return _make_tex_mat(
        "mat_lockup_trim",
        pack_rgb_png("lockup_trim_diff", d_at, "sRGB", flip_y=True, verify=True),
        pack_rgb_png("lockup_trim_arm", a_at, "Non-Color", flip_y=True, verify=True),
        pack_rgb_png("lockup_trim_nor", _clamp_nor(n_at), "Non-Color", flip_y=True, verify=True),
        0.90,
    )


def _raster_sdf_text(text: str, w: int, h: int, y0: float, y1: float, cw: float, gap: float, stroke: float) -> np.ndarray:
    x_start = (w - (len(text) * cw + max(0, len(text) - 1) * gap)) * 0.5
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist, ch_h = np.full((h, w), 1e6, np.float32), y1 - y0
    for idx, ch in enumerate(text):
        ox = x_start + idx * (cw + gap)
        for ax, ay, bx, by in _SDF_GLYPHS.get(ch, ()):
            x1, py1, vx, vy = ox + ax * cw, y0 + ay * ch_h, (bx - ax) * cw, (by - ay) * ch_h
            t = np.clip(((xx - x1) * vx + (yy - py1) * vy) / max(1e-6, vx * vx + vy * vy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (x1 + vx * t), yy - (py1 + vy * t)))
    return np.clip((stroke * 0.5 + 0.8 - dist) / 1.6, 0.0, 1.0)


def _build_sign_material() -> bpy.types.Material:
    w, h = 1024, 256
    bg, coral, teal, cream, shadow = (hex_rgb_srgb(c) for c in ("#15364a", "#e08a74", "#49b0ad", "#f4ecdc", "#0f2433"))
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    vign = 1.0 - 0.06 * np.clip(np.hypot((xx / w - 0.5) * 1.4, (yy / h - 0.5) * 1.8), 0.0, 1.0)
    canvas = np.clip(bg[None, None, :] * vign[:, :, None], 0.09, 1.0)
    for pad, thick, col in ((15, 8.0, coral), (29, 4.5, teal)):
        dh = np.minimum(np.abs(yy - pad), np.abs(yy - (h - 1 - pad)))
        dv = np.minimum(np.abs(xx - pad), np.abs(xx - (w - 1 - pad)))
        in_x = (xx >= pad - thick * 0.5 - 1.0) & (xx <= w - 1 - pad + thick * 0.5 + 1.0)
        in_y = (yy >= pad - thick * 0.5 - 1.0) & (yy <= h - 1 - pad + thick * 0.5 + 1.0)
        m_b = np.maximum(np.where(in_x, np.clip(thick * 0.5 + 0.8 - dh, 0.0, 1.0), 0.0),
                         np.where(in_y, np.clip(thick * 0.5 + 0.8 - dv, 0.0, 1.0), 0.0))
        canvas = canvas * (1.0 - m_b[:, :, None]) + col[None, None, :] * m_b[:, :, None]
    for rx, ry in ((46, 46), (w - 46, 46), (46, h - 46), (w - 46, h - 46)):
        m_r = np.clip(7.5 - np.hypot(xx - rx, yy - ry), 0.0, 1.0)
        canvas = canvas * (1.0 - m_r[:, :, None]) + coral[None, None, :] * m_r[:, :, None]
    m_sh = np.roll(np.roll(_raster_sdf_text("VICE LOCKUP 04", w, h, 78.0, 184.0, 50.0, 12.0, 12.0), 3, axis=0), 3, axis=1)
    mask = _raster_sdf_text("VICE LOCKUP 04", w, h, 74.0, 180.0, 50.0, 12.0, 12.0)
    canvas = canvas * (1.0 - 0.42 * m_sh[:, :, None]) + shadow[None, None, :] * (0.42 * m_sh[:, :, None])
    canvas = canvas * (1.0 - mask[:, :, None]) + cream[None, None, :] * mask[:, :, None]
    border_ao = np.clip(0.92 + 0.08 * np.minimum(np.minimum(xx, w - xx), np.minimum(yy, h - yy)) / 24.0, 0.92, 1.0)
    sign_arm = np.stack((border_ao[::2, ::2], np.full((h // 2, w // 2), 0.78, np.float32), np.zeros((h // 2, w // 2), np.float32)), axis=-1)
    # Masked text-only warm cream emission scaled for turntable night auto-boost (3.6x -> ~0.85 linear).
    em_col = np.array((0.52, 0.48, 0.41), dtype=np.float32)
    em_canvas = np.clip(em_col[None, None, :] * mask[:, :, None], 0.0, 1.0)
    return _make_tex_mat(
        "mat_lockup_sign",
        pack_rgb_png("lockup_sign_diff", np.clip(canvas, 0.0, 1.0), "sRGB", flip_y=False, verify=True),
        pack_rgb_png("lockup_sign_arm", sign_arm, "Non-Color", flip_y=False, verify=True),
        em_img=pack_rgb_png("lockup_sign_em", em_canvas, "sRGB", flip_y=False, verify=True),
        em_strength=0.65,
    )


def _build_walls(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    h, sy, ny, ex = ROOF_TOP_Z, -HALF_Y + WALL_T * 0.5, HALF_Y - WALL_T * 0.5, HALF_X - WALL_T * 0.5
    ws_l, ws_r, ws_cx, ws_w = WIN_S_X0 + IN_X, IN_X - WIN_S_X1, 0.5 * (WIN_S_X0 + WIN_S_X1), WIN_S_X1 - WIN_S_X0
    wn_l, wn_r, wn_cx, wn_w = WIN_N_X0 + IN_X, IN_X - WIN_N_X1, 0.5 * (WIN_N_X0 + WIN_N_X1), WIN_N_X1 - WIN_N_X0
    we_mid_l, we_w, we_cy, we_north_l = WIN_E_Y0 - DOOR_HY, WIN_E_Y1 - WIN_E_Y0, 0.5 * (WIN_E_Y0 + WIN_E_Y1), HALF_Y - WIN_E_Y1
    s_pier_l, ph, pt = HALF_Y - DOOR_HY, PARAPET_Z - ROOF_TOP_Z - 0.03, 0.20
    pz = ROOF_TOP_Z + ph * 0.5
    boxes = [
        ((-HALF_X + WALL_T * 0.5, 0.0, h * 0.5), (WALL_T, HALF_Y * 2.0, h), 0.016),
        ((-IN_X + wn_l * 0.5, ny, h * 0.5), (wn_l, WALL_T, h), 0.010),
        ((IN_X - wn_r * 0.5, ny, h * 0.5), (wn_r, WALL_T, h), 0.010),
        ((wn_cx, ny, WIN_Z0 * 0.5), (wn_w, WALL_T, WIN_Z0), 0.010),
        ((wn_cx, ny, 0.5 * (WIN_Z1 + h)), (wn_w, WALL_T, h - WIN_Z1), 0.010),
        ((-IN_X + ws_l * 0.5, sy, h * 0.5), (ws_l, WALL_T, h), 0.010),
        ((IN_X - ws_r * 0.5, sy, h * 0.5), (ws_r, WALL_T, h), 0.010),
        ((ws_cx, sy, WIN_Z0 * 0.5), (ws_w, WALL_T, WIN_Z0), 0.010),
        ((ws_cx, sy, 0.5 * (WIN_Z1 + h)), (ws_w, WALL_T, h - WIN_Z1), 0.010),
        ((ex, -DOOR_HY - s_pier_l * 0.5, h * 0.5), (WALL_T, s_pier_l, h), 0.016),
        ((ex, 0.0, 0.5 * (DOOR_H + h)), (WALL_T, DOOR_HY * 2.0, h - DOOR_H), 0.012),
        ((ex, DOOR_HY + we_mid_l * 0.5, h * 0.5), (WALL_T, we_mid_l, h), 0.010),
        ((ex, we_cy, WIN_E_Z0 * 0.5), (WALL_T, we_w, WIN_E_Z0), 0.010),
        ((ex, we_cy, 0.5 * (WIN_E_Z1 + h)), (WALL_T, we_w, h - WIN_E_Z1), 0.010),
        ((ex, HALF_Y - we_north_l * 0.5, h * 0.5), (WALL_T, we_north_l, h), 0.016),
        ((0.0, 0.0, 0.5 * (CEIL_Z + ROOF_TOP_Z)), (HALF_X * 2.0, HALF_Y * 2.0, ROOF_TOP_Z - CEIL_Z), 0.015),
        ((-HALF_X + pt * 0.5, 0.0, pz), (pt, HALF_Y * 2.0, ph), 0.012),
        ((HALF_X - pt * 0.5, 0.0, pz), (pt, HALF_Y * 2.0, ph), 0.012),
        ((0.0, HALF_Y - pt * 0.5, pz), (HALF_X * 2.0 - pt * 2.0, pt, ph), 0.012),
        ((0.0, -HALF_Y + pt * 0.5, pz), (HALF_X * 2.0 - pt * 2.0, pt, ph), 0.012),
        ((HALF_X - 0.11, 0.0, 3.21), (0.22, 3.08, 0.22), 0.012),
        ((HALF_X - 0.12, 0.0, 3.39), (0.24, 1.56, 0.22), 0.012),
    ]
    for sx in (-1.0, 1.0):
        for sy_c in (-1.0, 1.0):
            boxes.append(((sx * (HALF_X - 0.11), sy_c * (HALF_Y - 0.18), 3.17), (0.22, 0.36, 0.14), 0.010))
    for c, s, b in boxes:
        bmesh_bev_box(bm, c, s, b)
    apply_box_uv(bm, scale=0.45)
    obj = new_mesh_obj("lockup_walls", bm, mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=100)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.65)
    soften_vcol(obj, ao_floor=0.84, ao_blend=0.26, curv_blend=0.20, height_floor=0.46)
    return obj


def _build_floor(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh_bev_box(bm, (0.0, 0.0, FLOOR_Z * 0.5), (HALF_X * 2.0 - 0.04, HALF_Y * 2.0 - 0.04, FLOOR_Z), 0.006)
    # Chamfered threshold apron extending 0.48 m east past exterior wall (flush w/ canopy, widthX <= 5.20).
    x_back, x_top, x_bot, y_top, y_bot = 2.26, 2.71, 2.78, 0.87, 0.94
    bv = [bm.verts.new(p) for p in ((x_back, -y_bot, 0.0), (x_bot, -y_bot, 0.0), (x_bot, y_bot, 0.0), (x_back, y_bot, 0.0))]
    tv = [bm.verts.new(p) for p in ((x_back, -y_top, FLOOR_Z), (x_top, -y_top, FLOOR_Z), (x_top, y_top, FLOOR_Z), (x_back, y_top, FLOOR_Z))]
    bm.faces.new(list(reversed(bv)))
    bm.faces.new(tv)
    for i in range(4):
        bm.faces.new((bv[i], bv[(i + 1) % 4], tv[(i + 1) % 4], tv[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    apply_box_uv(bm, scale=0.42)
    obj = new_mesh_obj("lockup_floor", bm, mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=100)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.55)
    soften_vcol(obj, ao_floor=0.80, ao_blend=0.30, curv_blend=0.22, height_floor=0.44)
    return obj


def _build_trim(mat: bpy.types.Material) -> tuple[bpy.types.Object, tuple[float, float, float]]:
    bm = bmesh.new()
    bm.loops.layers.uv.verify()
    add_facade_art_deco(bm)
    add_west_utilities(bm)
    add_canopy_and_rooftop(bm)
    add_window_frame_y(bm, -HALF_Y + WALL_T * 0.5, WIN_S_X0, WIN_S_X1, WIN_Z0, WIN_Z1, -1.0)
    add_window_frame_y(bm, HALF_Y - WALL_T * 0.5, WIN_N_X0, WIN_N_X1, WIN_Z0, WIN_Z1, 1.0)
    add_window_frame_x(bm, HALF_X - WALL_T * 0.5, WIN_E_Y0, WIN_E_Y1, WIN_E_Z0, WIN_E_Z1, 1.0)
    door_parts = (
        ((HALF_X - WALL_T * 0.5, 0.0, DOOR_H + 0.010), (WALL_T + 0.05, DOOR_HY * 2.0 + 0.04, 0.024), "steel", 0.005),
        ((HALF_X + 0.025, 0.0, DOOR_H + 0.052), (0.065, DOOR_HY * 2.0 + 0.18, 0.08), "steel", 0.008),
        ((IN_X - 0.022, 0.875, 1.32), (0.042, 0.11, 0.16), "ivory", 0.006),
        ((IN_X - 0.045, 0.875, 1.32), (0.024, 0.032, 0.055), "steel", 0.004),
        ((IN_X - 0.015, 0.875, 2.12), (0.022, 0.022, 1.48), "steel", 0.004),
    )
    for c, s, r, b in door_parts:
        add_trim_box(bm, c, s, r, b)
    for sy in (-1.0, 1.0):
        add_trim_box(bm, (HALF_X - WALL_T * 0.5, sy * (DOOR_HY + 0.009), DOOR_H * 0.5), (WALL_T + 0.04, 0.018, DOOR_H), "steel", 0.004)
        add_trim_box(bm, (HALF_X + 0.02, sy * (DOOR_HY + 0.044), DOOR_H * 0.5 + 0.02), (0.055, 0.072, DOOR_H + 0.04), "steel", 0.008)
    for ry in (-1.30, 0.0, 1.30):
        add_trim_box(bm, (0.0, ry, CEIL_Z - 0.05), (IN_X * 2.0, 0.11, 0.10), "steel", 0.008)
    add_interior_ammo_rack(bm)
    bulb_pos = add_interior_pendant_shade(bm, LAMP_XY, LAMP_RIM_Z, CEIL_Z)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = new_mesh_obj("lockup_trim", bm, mat, smooth=False, recalc=False)
    assert len(obj.data.uv_layers) == 1, f"Expected 1 UV layer on lockup_trim, got {list(obj.data.uv_layers.keys())}"
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=100)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.50)
    soften_vcol(obj, ao_floor=0.80, ao_blend=0.28, curv_blend=0.22, height_floor=0.44)
    return obj, bulb_pos


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh_bev_box(bm, (0.5 * (WIN_S_X0 + WIN_S_X1), -HALF_Y + WALL_T * 0.5, 0.5 * (WIN_Z0 + WIN_Z1)), (WIN_S_X1 - WIN_S_X0 - 0.06, 0.014, WIN_Z1 - WIN_Z0 - 0.06), 0.002)
    bmesh_bev_box(bm, (0.5 * (WIN_N_X0 + WIN_N_X1), HALF_Y - WALL_T * 0.5, 0.5 * (WIN_Z0 + WIN_Z1)), (WIN_N_X1 - WIN_N_X0 - 0.06, 0.014, WIN_Z1 - WIN_Z0 - 0.06), 0.002)
    bmesh_bev_box(bm, (HALF_X - WALL_T * 0.5, 0.5 * (WIN_E_Y0 + WIN_E_Y1), 0.5 * (WIN_E_Z0 + WIN_E_Z1)), (0.014, WIN_E_Y1 - WIN_E_Y0 - 0.06, WIN_E_Z1 - WIN_E_Z0 - 0.06), 0.002)
    apply_box_uv(bm, scale=1.0)
    return new_mesh_obj("lockup_glass", bm, mat)


def _build_sign(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    hw, hh, z_c, x_back, x_front = 1.12, 0.25, 2.75, HALF_X + 0.01, HALF_X + 0.11
    side_faces = bmesh_bev_box(bm, (0.5 * (x_back + x_front), 0.0, z_c), (x_front - x_back, hw * 2.0, hh * 2.0), 0.012)
    for f in side_faces:
        for loop in f.loops:
            loop[uv].uv = (0.004, 0.004)
    bmesh.ops.recalc_face_normals(bm, faces=side_faces)
    fx, y0, y1, z0, z1 = x_front + 0.004, -hw + 0.015, hw - 0.015, z_c - hh + 0.015, z_c + hh - 0.015
    face = bm.faces.new((bm.verts.new((fx, y0, z0)), bm.verts.new((fx, y1, z0)), bm.verts.new((fx, y1, z1)), bm.verts.new((fx, y0, z1))))
    face.normal_update()
    if face.normal.x < 0.0:
        face.normal_flip()
    for loop in face.loops:
        loop[uv].uv = (0.0 if loop.vert.co.y < 0.0 else 1.0, 0.0 if loop.vert.co.z < z_c else 1.0)
    return new_mesh_obj("lockup_sign", bm, mat, smooth=False, recalc=False)


def _build_lamp_bulb(pos: tuple[float, float, float], mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=LAMP_BULB_RADIUS, matrix=mathutils.Matrix.Translation(pos))
    apply_box_uv(bm, scale=2.0)
    return new_mesh_obj("lockup_lamp_bulb", bm, mat, smooth=True)


def build_stash_house(out_dir: str) -> None:
    clear_scene()
    glass_mat = make_tinted_glass_mat("mat_lockup_glass", hex_to_linear("#101a28"), roughness=0.04, metallic=0.0, ior=1.52, alpha=0.76, specular_ior_level=0.95)
    bsdf_g = ensure_node_tree(glass_mat).nodes.get("Principled BSDF")
    if bsdf_g is not None:
        if "Transmission Weight" in bsdf_g.inputs:
            bsdf_g.inputs["Transmission Weight"].default_value = 0.0
        if "Coat Weight" in bsdf_g.inputs:
            bsdf_g.inputs["Coat Weight"].default_value = 1.0
            bsdf_g.inputs["Coat Roughness"].default_value = 0.02
    bulb_mat = make_emissive_mat("mat_lockup_lamp_bulb", hex_to_linear("#ffcb78"), 0.14, hex_to_linear("#ffcb78"), 3.2)
    walls, floor = _build_walls(_build_walls_material()), _build_floor(_build_floor_material())
    trim, bulb_pos = _build_trim(_build_trim_atlas_material())
    decimate_object(trim, 4500, preserve_sharp=True)
    objs = [walls, floor, trim, _build_glass(glass_mat), _build_sign(_build_sign_material()), _build_lamp_bulb(bulb_pos, bulb_mat)]
    reground_z0(objs)
    drop_unused_images()
    for o in objs:
        print(f"  {o.name}: {tri_count(o):,} tris")
    export_glb(os.path.join(out_dir, "stash_house.glb"), textures_max=True, export_vertex_color="ACTIVE")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", default=os.path.join(_SCRIPTS_ROOT, "..", "..", "web", "public", "assets"))
    build_stash_house(os.path.abspath(p.parse_args(argv).out_dir))
