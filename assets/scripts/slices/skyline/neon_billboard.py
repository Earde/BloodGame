"""Blender 5.3 builder for rooftop 'VICE COAST' neon billboard (neon_billboard.glb)."""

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

MAX_TRIS = 2200
SIGN_HALF_Y = 3.55
SIGN_Z0 = 4.35
SIGN_Z1 = 8.65


def _arc_segs(cx: float, cy: float, rx: float, ry: float, a0: float, a1: float, n: int = 8) -> list[tuple[float, float, float, float]]:
    pts = [(cx + math.cos(a0 + (a1 - a0) * i / n) * rx, cy + math.sin(a0 + (a1 - a0) * i / n) * ry) for i in range(n + 1)]
    return [(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) for i in range(n)]


_NEON_GLYPHS: dict[str, list[tuple[float, float, float, float]]] = {
    "V": [(0.06, 0.02, 0.50, 0.98), (0.94, 0.02, 0.50, 0.98)],
    "I": [(0.50, 0.02, 0.50, 0.98), (0.20, 0.02, 0.80, 0.02), (0.20, 0.98, 0.80, 0.98)],
    "C": _arc_segs(0.54, 0.50, 0.42, 0.48, math.radians(-42), math.radians(-318), 10),
    "E": [(0.16, 0.02, 0.16, 0.98), (0.16, 0.02, 0.88, 0.02), (0.16, 0.50, 0.72, 0.50), (0.16, 0.98, 0.88, 0.98)],
    "O": _arc_segs(0.50, 0.50, 0.42, 0.48, 0.0, math.tau, 14),
    "A": [(0.06, 0.98, 0.50, 0.02), (0.94, 0.98, 0.50, 0.02), (0.25, 0.64, 0.75, 0.64)],
    "S": (
        _arc_segs(0.50, 0.27, 0.36, 0.25, math.radians(-18), math.radians(-270), 8)
        + _arc_segs(0.50, 0.73, 0.36, 0.25, math.radians(-90), math.radians(162), 8)
    ),
    "T": [(0.06, 0.02, 0.94, 0.02), (0.50, 0.02, 0.50, 0.98)],
}


def _text_sdf(h: int, w: int, text: str, x0: float, y0: float, ch: float, cw: float, gap: float) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.full((h, w), 1e9, np.float32)
    cx = x0
    for ch_s in text:
        if ch_s == " ":
            cx += cw * 0.45
            continue
        for ax, ay, bx, by in _NEON_GLYPHS.get(ch_s, ()):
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


def _build_steel_mat() -> bpy.types.Material:
    sz = 256
    mac = tileable_fbm(sz, sz, 6, 6, 3, 29)
    fine = tileable_fbm(sz, sz, 24, 24, 2, 83)
    diff = clamp_dielectric_srgb(hex_rgb_srgb("#37424c")[None, None, :] * (0.92 + mac[:, :, None] * 0.14 + fine[:, :, None] * 0.06))
    ao = np.clip(0.76 + (mac + 0.5) * 0.22, 0.70, 1.0)
    rough = np.clip(0.42 + mac * 0.10 + fine * 0.05, 0.32, 0.58)
    arm = np.stack((ao, rough, np.full_like(rough, 0.68)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(fine * 0.4 + mac * 0.15, 1.0), min_z=0.78)
    return make_arm_pbr_mat(
        "mat_bb_steel",
        pack_rgb_png("bb_steel_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("bb_steel_arm", arm, "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("bb_steel_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.45,
        metallic_guard=1.0,
        zero_emission=True,
    )


def _build_backing_mat() -> bpy.types.Material:
    sz = 256
    mac = tileable_fbm(sz, sz, 8, 8, 3, 107)
    yy = np.linspace(0.0, 1.0, sz, dtype=np.float32)[:, None]
    ribs = np.sin(yy * math.tau * 12.0) * 0.06
    diff = clamp_dielectric_srgb(hex_rgb_srgb("#193842")[None, None, :] * (0.92 + mac[:, :, None] * 0.10 + ribs[:, :, None] * 0.4))
    ao = np.clip(0.80 + (mac + 0.5) * 0.18 + ribs * 0.6, 0.72, 1.0)
    rough = np.clip(0.50 + mac * 0.08, 0.40, 0.62)
    arm = np.stack((ao, rough, np.full_like(rough, 0.24)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(ribs * 0.6 + mac * 0.1, 1.3), min_z=0.76)
    return make_arm_pbr_mat(
        "mat_bb_backing",
        pack_rgb_png("bb_backing_diff", diff, "sRGB", flip_y=False, verify=True),
        pack_rgb_png("bb_backing_arm", arm, "Non-Color", flip_y=False, verify=True),
        pack_rgb_png("bb_backing_nor_gl", nor, "Non-Color", flip_y=False, verify=True),
        normal_strength=0.55,
        metallic_guard=1.0,
        zero_emission=True,
    )


def _build_sign_mat() -> bpy.types.Material:
    """1024x512 crisp SDF 'VICE COAST' neon sign in coral #ff7a6b & cyan #4ae3dc on deep teal."""
    h, w = 512, 1024
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    bg = np.broadcast_to(hex_rgb_srgb("#21404e"), (h, w, 3)).copy()
    grad = np.clip(1.06 - 0.22 * np.abs(yy / (h - 1.0) - 0.5) * 2.0, 0.84, 1.06)
    bg *= grad[:, :, None]
    emit = np.zeros((h, w, 3), np.float32)

    coral = hex_rgb_srgb("#ff5c4d")
    cyan = hex_rgb_srgb("#2ce8de")
    hot_w = hex_rgb_srgb("#fff4eb")
    shadow = hex_rgb_srgb("#07131a")

    # Stepped Art Deco double neon border frame
    rx, ry = w * 0.5 - 32.0, h * 0.5 - 30.0
    box_sdf = np.hypot(np.maximum(np.abs(xx - w * 0.5) - (rx - 32.0), 0.0), np.maximum(np.abs(yy - h * 0.5) - (ry - 32.0), 0.0)) - 32.0
    b_outer = np.clip(1.0 - (np.abs(box_sdf + 6.0) - 5.2) / 1.8, 0.0, 1.0)
    b_inner = np.clip(1.0 - (np.abs(box_sdf + 22.0) - 3.2) / 1.6, 0.0, 1.0)

    # Staggered stacked bold Art Deco neon lettering matching ref-hero.jpg
    dv = _text_sdf(h, w, "VICE", 136.0, 62.0, 174.0, 128.0, 34.0)
    dc = _text_sdf(h, w, "COAST", 192.0, 274.0, 174.0, 118.0, 26.0)

    # Subtle localized neon glow halo on velvety matte teal backing
    halo_v = np.exp(-(dv / 34.0) ** 2) * 0.18
    halo_c = np.exp(-(dc / 34.0) ** 2) * 0.18
    bg += coral[None, None, :] * halo_v[:, :, None] + cyan[None, None, :] * halo_c[:, :, None]

    # Crisp deco divider speedline tucked cleanly between VICE and COAST
    bar1 = np.clip(1.0 - np.maximum(np.abs(yy - 254.0) - 4.5, np.abs(xx - 440.0) - 335.0) / 1.6, 0.0, 1.0)

    def _mix_d(m: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(m, 0.0, 1.0)[:, :, None]
        bg[:] = bg * (1.0 - a) + col[None, None, :] * a

    def _mix_e(m: np.ndarray, col: np.ndarray) -> None:
        a = np.clip(m, 0.0, 1.0)[:, :, None]
        emit[:] = np.maximum(emit, col[None, None, :] * a)

    _mix_d(b_outer, coral)
    _mix_e(b_outer, coral * 0.96)
    _mix_d(b_inner, cyan)
    _mix_e(b_inner, cyan * 0.94)
    _mix_d(bar1, cyan)
    _mix_e(bar1, cyan * 0.92)

    # Crisp drop shadows for sharp daytime legibility
    _mix_d((21.0 - np.roll(np.roll(dv, 10, 0), 9, 1)) / 2.2, shadow)
    _mix_d((21.0 - np.roll(np.roll(dc, 10, 0), 9, 1)) / 2.2, shadow)

    # Outer glowing neon glass tube + tight bright inner filament
    mv_tube = np.clip((16.5 - dv) / 1.7, 0.0, 1.0)
    mv_core = np.clip((4.8 - dv) / 1.5, 0.0, 1.0)
    mc_tube = np.clip((16.5 - dc) / 1.7, 0.0, 1.0)
    mc_core = np.clip((4.8 - dc) / 1.5, 0.0, 1.0)

    _mix_d(mv_tube, coral)
    _mix_d(mv_core, hot_w * 0.94)
    _mix_d(mc_tube, cyan)
    _mix_d(mc_core, hot_w * 0.94)
    _mix_e(mv_tube, coral)
    _mix_e(mv_core, hot_w)
    _mix_e(mc_tube, cyan)
    _mix_e(mc_core, hot_w)

    bg_clamped = clamp_dielectric_srgb(bg, lo=28.0 / 255.0, hi=230.0 / 255.0)
    # High matte roughness (0.86) on enamel backing prevents sunset washout!
    rough = np.where(emit.max(axis=2) > 0.14, 0.12, 0.86).astype(np.float32)
    arm = np.stack((np.full((h, w), 0.94, np.float32), rough, np.zeros((h, w), np.float32)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(np.clip(mv_tube + mc_tube + b_outer + b_inner, 0.0, 1.0) * 0.42, 1.3), min_z=0.82)

    # Downscale secondary flat-panel ARM/nor_gl to 256x128 (-5.1 MB VRAM, zero visual loss)
    arm_s = arm[::4, ::4]
    nor_s = nor[::4, ::4]
    diff_img = pack_rgb_png("bb_sign_diff", bg_clamped, "sRGB", flip_y=False, verify=True)
    emit_img = pack_rgb_png("bb_sign_emit", np.clip(emit, 0.0, 1.0), "sRGB", flip_y=False, verify=True)
    arm_img = pack_rgb_png("bb_sign_arm", arm_s, "Non-Color", flip_y=False, verify=True)
    nor_img = pack_rgb_png("bb_sign_nor_gl", nor_s, "Non-Color", flip_y=False, verify=True)
    mat = make_arm_pbr_mat("mat_bb_sign", diff_img, arm_img, nor_img, 0.18, ext="CLIP", double_sided=False, metallic_guard=0.0)
    mat.use_backface_culling = True
    _wire_emission(mat, emit_img, 2.8, ext="CLIP")
    return mat


def _build_flood_mat() -> bpy.types.Material:
    sz = 64
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32) / (sz - 1.0)
    r = np.hypot((xx - 0.5) * 2.0, (yy - 0.5) * 2.0)
    glow = np.clip(1.0 - r * 0.42, 0.55, 1.0)
    rgb = np.clip(hex_rgb_srgb("#ffe2b0")[None, None, :] * glow[:, :, None], 0.0, 1.0)
    diff_img = pack_rgb_png("bb_flood_diff", clamp_dielectric_srgb(rgb), "sRGB", flip_y=False, verify=True)
    emit_img = pack_rgb_png("bb_flood_emit", rgb, "sRGB", flip_y=False, verify=True)
    arm_img = pack_rgb_png("bb_flood_arm", np.stack((np.ones((sz, sz), np.float32), np.full((sz, sz), 0.14, np.float32), np.zeros((sz, sz), np.float32)), -1), "Non-Color", flip_y=False, verify=True)
    nor_h = 0.25 * np.sin(xx * math.tau * 6.0) + 0.20 * tileable_fbm(sz, sz, 6, 6, 2, 41)
    nor_img = pack_rgb_png("bb_flood_nor_gl", clamp_nor_gl(height_to_normal(nor_h, 0.8), min_z=0.86), "Non-Color", flip_y=False, verify=True)
    mat = make_arm_pbr_mat("mat_bb_flood", diff_img, arm_img, nor_img, 0.05, ext="CLIP", metallic_guard=0.0)
    _wire_emission(mat, emit_img, 3.2, ext="CLIP")
    return mat


def _add_strut(bm: bmesh.types.BMesh, p0: tuple[float, float, float], p1: tuple[float, float, float], radius: float, mat_idx: int) -> None:
    v0, v1 = mathutils.Vector(p0), mathutils.Vector(p1)
    d = v1 - v0
    length = d.length
    if length < 1e-4:
        return
    quat = mathutils.Vector((0.0, 0.0, 1.0)).rotation_difference(d.normalized())
    xf = mathutils.Matrix.Translation((v0 + v1) * 0.5) @ quat.to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((radius * 2.0, radius * 2.0, length, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vs = set(res["verts"])
    for f in {f for v in vs for f in v.link_faces}:
        if all(v in vs for v in f.verts):
            f.material_index = mat_idx
            f.smooth = False


def _add_box(bm: bmesh.types.BMesh, center, size, mat_idx: int, rot=None) -> None:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4)) @ mathutils.Matrix.Diagonal((*size, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf)
    vs = set(res["verts"])
    for f in {f for v in vs for f in v.link_faces}:
        if all(v in vs for v in f.verts):
            f.material_index = mat_idx
            f.smooth = False


def _build_frame(steel_mat: bpy.types.Material, backing_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Twin primary vertical steel columns + base anchor plates
    for sy in (-2.25, 2.25):
        _add_box(bm, (-0.24, sy, 0.08), (0.58, 0.52, 0.16), 0)
        _add_box(bm, (-0.22, sy, 4.30), (0.24, 0.22, 8.60), 0)
        # Rear diagonal A-frame brace from -X anchor up to main spine
        _add_box(bm, (-0.64, sy, 0.06), (0.30, 0.30, 0.12), 0)
        _add_strut(bm, (-0.64, sy, 0.08), (-0.24, sy, 5.20), 0.065, 0)
        _add_strut(bm, (-0.48, sy, 2.30), (-0.22, sy, 2.30), 0.045, 0)

    # Secondary upper corner lattice posts matching ref-hero.jpg steel scaffold
    for sy in (-3.50, 3.50):
        _add_box(bm, (-0.08, sy, 6.50), (0.14, 0.14, 4.40), 0)
        _add_strut(bm, (-0.22, 2.25 if sy > 0 else -2.25, 3.85), (-0.08, sy, 4.35), 0.050, 0)

    # Horizontal & diagonal cross-bracing between main columns
    for z in (1.45, 2.85, 4.20, 5.65, 7.10, 8.48):
        _add_strut(bm, (-0.22, -2.25, z), (-0.22, 2.25, z), 0.052, 0)
    for z0, z1 in ((0.20, 1.45), (1.45, 2.85), (2.85, 4.20), (4.20, 5.65), (5.65, 7.10), (7.10, 8.48)):
        _add_strut(bm, (-0.22, -2.25, z0), (-0.22, 2.25, z1), 0.036, 0)
        _add_strut(bm, (-0.22, 2.25, z0), (-0.22, -2.25, z1), 0.036, 0)

    # Rear sign stiffener lattice rails across upper panel back
    for sy in (-3.45, -1.15, 1.15, 3.45):
        _add_strut(bm, (-0.04, sy, SIGN_Z0), (-0.04, sy, SIGN_Z1), 0.045, 0)

    # Solid opaque deep-teal rear backing plate + raised side bezel shroud (zero bleed backward!)
    _add_box(bm, (0.09, 0.0, 0.5 * (SIGN_Z0 + SIGN_Z1)), (0.14, SIGN_HALF_Y * 2.0 + 0.16, SIGN_Z1 - SIGN_Z0 + 0.18), 1)
    # Bezel trim frames around sign edges
    _add_box(bm, (0.17, 0.0, SIGN_Z1 + 0.07), (0.08, SIGN_HALF_Y * 2.0 + 0.24, 0.12), 0)
    _add_box(bm, (0.17, 0.0, SIGN_Z0 - 0.07), (0.08, SIGN_HALF_Y * 2.0 + 0.24, 0.12), 0)
    for sy in (-SIGN_HALF_Y - 0.07, SIGN_HALF_Y + 0.07):
        _add_box(bm, (0.17, sy, 0.5 * (SIGN_Z0 + SIGN_Z1)), (0.08, 0.12, SIGN_Z1 - SIGN_Z0 + 0.26), 0)

    # Lower maintenance catwalk deck + knee brackets + slim front toe rail
    _add_box(bm, (0.28, 0.0, 4.10), (0.88, 6.80, 0.07), 0)
    for sy in (-2.90, -1.45, 0.0, 1.45, 2.90):
        _add_strut(bm, (-0.18, sy, 3.60), (0.64, sy, 4.08), 0.040, 0)
    _add_box(bm, (0.69, 0.0, 4.20), (0.04, 6.80, 0.16), 0)

    # 3 angled floodlight steel cans & mounting arms (lenses live in separate emissive mesh!)
    tilt = mathutils.Matrix.Rotation(math.radians(-38.0), 4, "Y")
    for sy in (-2.20, 0.0, 2.20):
        _add_strut(bm, (0.62, sy, 4.12), (0.66, sy, 4.34), 0.028, 0)
        _add_box(bm, (0.62, sy, 4.39), (0.16, 0.34, 0.12), 0, tilt)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=0.45)
    me = bpy.data.meshes.new("billboard_frame")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("billboard_frame", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(steel_mat)
    obj.data.materials.append(backing_mat)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=70)
    bake_ao_cavity_height_vcol(obj, samples=8, attr_name="Col", distance=1.0)
    soften_vcol(obj, ao_floor=0.72, ao_blend=0.38, curv_blend=0.25, height_floor=0.45)
    return obj


def _build_sign(sign_mat: bpy.types.Material) -> bpy.types.Object:
    """Single-sided +X East-facing neon sign quad proud of backing plate (zero z-fighting)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    x_s = 0.178
    f = bm.faces.new((
        bm.verts.new((x_s, -SIGN_HALF_Y, SIGN_Z0)),
        bm.verts.new((x_s, SIGN_HALF_Y, SIGN_Z0)),
        bm.verts.new((x_s, SIGN_HALF_Y, SIGN_Z1)),
        bm.verts.new((x_s, -SIGN_HALF_Y, SIGN_Z1)),
    ))
    f.smooth = False
    for loop, coord in zip(f.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        loop[uv].uv = coord
    me = bpy.data.meshes.new("billboard_sign")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("billboard_sign", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(sign_mat)
    return obj


def _build_floodlights(flood_mat: bpy.types.Material) -> bpy.types.Object:
    """3 glowing warm uplight lenses mounted inside the catwalk floodlight cans."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    tilt = mathutils.Matrix.Rotation(math.radians(-38.0), 4, "Y")
    for sy in (-2.20, 0.0, 2.20):
        c = mathutils.Vector((0.575, sy, 4.445))
        hw, hd = 0.135, 0.048
        pts = [
            c + (tilt @ mathutils.Vector((-hd, -hw, 0.0))),
            c + (tilt @ mathutils.Vector((hd, -hw, 0.0))),
            c + (tilt @ mathutils.Vector((hd, hw, 0.0))),
            c + (tilt @ mathutils.Vector((-hd, hw, 0.0))),
        ]
        f = bm.faces.new([bm.verts.new(p) for p in pts])
        f.smooth = False
        for loop, coord in zip(f.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
            loop[uv].uv = coord
    me = bpy.data.meshes.new("billboard_floodlights")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("billboard_floodlights", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(flood_mat)
    return obj


def build_neon_billboard(out_dir: str) -> None:
    """Build and export ``neon_billboard.glb`` and ``neon_billboard_lod1.glb``."""
    clear_scene()
    os.makedirs(out_dir, exist_ok=True)
    frame = _build_frame(_build_steel_mat(), _build_backing_mat())
    sign = _build_sign(_build_sign_mat())
    floods = _build_floodlights(_build_flood_mat())
    objs = [frame, sign, floods]
    reground_z0(objs)
    total_tris = sum(tri_count(o) for o in objs)
    assert total_tris <= MAX_TRIS, f"neon_billboard tris={total_tris} > {MAX_TRIS}"
    drop_unused_images()
    out_path = os.path.join(out_dir, "neon_billboard.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    export_lod1_glb(out_path, ratio=0.40, min_tris=100)
    bmin, bmax = world_bounds(objs)
    print(
        f"NEON_BILLBOARD | tris={total_tris} (frame={tri_count(frame)}, sign={tri_count(sign)}, floods={tri_count(floods)}) | "
        f"mats={len(bpy.data.materials)} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | "
        f"minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build neon_billboard.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_neon_billboard(os.path.abspath(_parse_args().out_dir))
