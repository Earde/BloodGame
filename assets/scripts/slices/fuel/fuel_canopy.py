"""Blender 5.3 builder for the Vice Fuel Art Deco drive-under canopy (fuel_canopy.glb).

Footprint (Blender Z-up -> glTF Y-up): X in [-2.60, +2.60] (5.20 m), Y in [-4.20, +4.20] (8.40 m),
Z in [0.00, 4.35] (4.35 m, minY = 0.000). Rounded-corner cantilevered slab (soffit z=3.65 m,
parapet coping z=4.27 m, end-cap Deco speed-fins peaking z=4.35 m), wrap-around teal/coral/chrome
speed stripes, 2 fluted Art Deco columns at (0, +/-2.60) on a chamfered 1.20 x 6.00 m raised pump
island curb (flush top z=0.140 m), and 6 recessed warm emissive soffit downlights.
Exports 3 meshes (fuel_canopy_body, fuel_canopy_trim, fuel_canopy_lights), 4 ARM-occluded materials.
"""
from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import numpy as np

_SCRIPTS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_ROOT not in sys.path:
    sys.path.insert(0, _SCRIPTS_ROOT)

from lib.arm_materials import (
    clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol,
)
from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol,
    clear_scene, drop_unused_images, export_glb, reground_z0, rounded_rect_pts, tri_count, world_bounds,
)
from lib.pbr_materials import wire_gltf_occlusion
from lib.texture_utils import height_to_normal, hex_rgb_srgb, load_image_np, tileable_fbm

STUCCO_DIR = os.path.join(SOURCES_DIR, "textures", "white_stucco_02")
CORAL_DIR = os.path.join(SOURCES_DIR, "textures", "coral_fort_wall_01")

CANOPY_HX, CANOPY_HY, CANOPY_R, CANOPY_SEGS = 2.575, 4.150, 0.720, 5
SOFFIT_Z, FASCIA_TOP_Z, PARAPET_TOP_Z, DECK_Z, CROWN_PEAK_Z = 3.650, 4.215, 4.270, 4.020, 4.350
ISLAND_HX, ISLAND_HY, ISLAND_TOP_Z, ISLAND_CHAMFER_Z, ISLAND_CHAMFER_IN = 0.600, 3.000, 0.140, 0.105, 0.032
COL_YS = (-2.600, 2.600)
LIGHT_XS, LIGHT_YS = (-1.450, 1.450), (-2.350, 0.000, 2.350)
LIGHT_R_IN, LIGHT_R_OUT = 0.172, 0.218
LIGHT_SKIRT_Z, LIGHT_MID_Z, LIGHT_CTR_Z = 3.615, 3.603, 3.597


def _build_body_mat() -> bpy.types.Material:
    """512px ARM atlas: V=[0,0.5] cream stucco (#ddd0ba, r=0.84..0.90); V=[0.5,1] warm concrete (r=0.88..0.95, dark curb base)."""
    s_d = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_diffuse_1k.jpg"), "Non-Color", 512)
    s_a = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_arm_1k.jpg"), "Non-Color", 512)
    s_n = load_image_np(os.path.join(STUCCO_DIR, "white_stucco_02_nor_gl_1k.png"), "Non-Color", 256)
    c_d = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_diffuse_1k.jpg"), "Non-Color", 512)
    c_a = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_arm_1k.jpg"), "Non-Color", 512)
    c_n = load_image_np(os.path.join(CORAL_DIR, "coral_fort_wall_01_nor_gl_1k.png"), "Non-Color", 256)
    diff = np.empty((512, 512, 3), np.float32)
    arm = np.empty((512, 512, 3), np.float32)
    nor = np.empty((256, 256, 3), np.float32)

    s_luma = 0.2126 * s_d[:256, :, 0] + 0.7152 * s_d[:256, :, 1] + 0.0722 * s_d[:256, :, 2]
    s_rel = np.clip((s_luma - float(s_luma.mean())) * 0.75, -0.06, 0.05)[:, :, None]
    diff[:256] = clamp_dielectric_srgb(hex_rgb_srgb("#ddd0ba")[None, None, :] + s_rel * 0.55)
    s_ao = np.clip(0.80 + (s_a[:256, :, 0] - float(s_a[:256, :, 0].min())) * 0.22, 0.78, 1.0)
    s_rg = np.clip(0.87 + (s_a[:256, :, 1] - float(s_a[:256, :, 1].mean())) * 0.16, 0.84, 0.90)
    arm[:256] = np.stack((s_ao, s_rg, np.zeros((256, 512), np.float32)), axis=-1)
    nor[:128] = clamp_nor_gl(s_n[:128], 0.68)

    c_luma = 0.2126 * c_d[256:, :, 0] + 0.7152 * c_d[256:, :, 1] + 0.0722 * c_d[256:, :, 2]
    fbm = tileable_fbm(256, 512, 8, 8, 3, 41)
    c_rel = np.clip((c_luma - float(c_luma.mean())) * 0.28 + fbm * 0.09, -0.07, 0.06)[:, :, None]
    # Vertical weathering ramp across V=[0.5,1]: darkened ~0.76x base curb (z=0..0.06m) -> clean warm concrete upper.
    t_v = np.linspace(0.0, 1.0, 256, dtype=np.float32)
    curb_shade = np.interp(t_v, (0.0, 0.30, 0.62, 0.82, 1.0), (0.74, 0.76, 0.90, 0.98, 1.00))[:, None, None]
    diff[256:] = clamp_dielectric_srgb((hex_rgb_srgb("#a8a196")[None, None, :] + c_rel) * curb_shade)
    c_ao = np.clip(0.76 + (c_a[256:, :, 0] - float(c_a[256:, :, 0].min())) * 0.24, 0.74, 1.0)
    c_rg_bias = np.interp(t_v, (0.0, 0.45, 1.0), (0.935, 0.915, 0.910))[:, None]
    c_rg = np.clip(c_rg_bias + (c_a[256:, :, 1] - float(c_a[256:, :, 1].mean())) * 0.16, 0.88, 0.95)
    arm[256:] = np.stack((c_ao, c_rg, np.zeros((256, 512), np.float32)), axis=-1)
    nor[128:] = clamp_nor_gl(c_n[128:], 0.68)

    return make_arm_pbr_mat(
        "mat_fuel_canopy_body", pack_jpeg_image("fc_body_diff", diff, "sRGB", 86),
        pack_jpeg_image("fc_body_arm", arm, "Non-Color", 88),
        pack_jpeg_image("fc_body_nor_gl", nor, "Non-Color", 92), 0.65, zero_emission=True,
    )


def _build_trim_paint_mat() -> bpy.types.Material:
    """256px ARM atlas: satin enamel teal (#43948f) & coral (#d98276), roughness 0.36..0.44."""
    nt, nc = tileable_fbm(128, 256, 8, 8, 3, 103), tileable_fbm(128, 256, 10, 10, 3, 151)
    diff, arm = np.empty((256, 256, 3), np.float32), np.empty((256, 256, 3), np.float32)
    diff[:128] = clamp_dielectric_srgb(hex_rgb_srgb("#43948f")[None, None, :] + nt[:, :, None] * 0.045)
    arm[:128] = np.stack((np.clip(0.88 + nt * 0.08, 0.80, 0.98), np.clip(0.40 + nt * 0.06, 0.36, 0.44), np.full_like(nt, 0.18)), axis=-1)
    diff[128:] = clamp_dielectric_srgb(hex_rgb_srgb("#d98276")[None, None, :] + nc[:, :, None] * 0.045)
    arm[128:] = np.stack((np.clip(0.86 + nc * 0.08, 0.78, 0.98), np.clip(0.40 + nc * 0.06, 0.36, 0.44), np.zeros_like(nc)), axis=-1)
    nor = clamp_nor_gl(height_to_normal(np.concatenate((nt[::2, ::2], nc[::2, ::2]), axis=0), 0.95), 0.80)
    return make_arm_pbr_mat(
        "mat_fuel_canopy_trim_paint", pack_jpeg_image("fc_trim_diff", diff, "sRGB", 88),
        pack_jpeg_image("fc_trim_arm", arm, "Non-Color", 88),
        pack_jpeg_image("fc_trim_nor_gl", nor, "Non-Color", 92), 0.38, zero_emission=True,
    )


def _build_chrome_mat() -> bpy.types.Material:
    """256px brushed chrome ARM material (#cbd1d9, r=0.16..0.24, m=0.94)."""
    brush = tileable_fbm(256, 256, 48, 3, 2, 223)
    diff = np.clip(hex_rgb_srgb("#cbd1d9")[None, None, :] + brush[:, :, None] * 0.045, 0.68, 0.90).astype(np.float32)
    arm = np.stack((np.clip(0.92 + brush * 0.06, 0.84, 1.0), np.clip(0.19 + brush * 0.07, 0.14, 0.25), np.full_like(brush, 0.94)), axis=-1).astype(np.float32)
    nor = clamp_nor_gl(height_to_normal(brush[::2, ::2], 0.55), 0.86)
    return make_arm_pbr_mat(
        "mat_fuel_canopy_chrome", pack_jpeg_image("fc_chrome_diff", diff, "sRGB", 90),
        pack_jpeg_image("fc_chrome_arm", arm, "Non-Color", 90),
        pack_jpeg_image("fc_chrome_nor_gl", nor, "Non-Color", 92), 0.24, zero_emission=True,
    )


def _build_lights_mat() -> bpy.types.Material:
    """128px warm frosted emissive soffit downlight lens with ARM occlusion."""
    f = tileable_fbm(128, 128, 8, 8, 2, 281)
    diff = np.clip(hex_rgb_srgb("#ffe6b8")[None, None, :] + f[:, :, None] * 0.03, 0.82, 0.98).astype(np.float32)
    arm = np.stack((np.clip(0.94 + f * 0.05, 0.88, 1.0), np.clip(0.22 + f * 0.06, 0.16, 0.28), np.zeros_like(f)), axis=-1).astype(np.float32)
    nor = clamp_nor_gl(height_to_normal(f, 0.45), 0.88)
    mat = make_arm_pbr_mat(
        "mat_fuel_canopy_lights", pack_jpeg_image("fc_lights_diff", diff, "sRGB", 88),
        pack_jpeg_image("fc_lights_arm", arm, "Non-Color", 88),
        pack_jpeg_image("fc_lights_nor_gl", nor, "Non-Color", 92), 0.18,
    )
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.78, 0.46, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 2.4
    sep = next((n for n in mat.node_tree.nodes if n.type == "SEPARATE_COLOR"), None)
    if sep is not None:
        wire_gltf_occlusion(mat.node_tree, sep.outputs["Red"])
    return mat


def _stadium_pts(hx: float, hy: float, segs: int = 12) -> list[tuple[float, float]]:
    """CCW 2D stadium perimeter with semicircular endcaps of radius ``hx``."""
    cy = max(0.0, hy - hx)
    top = [(math.cos(math.pi * i / segs) * hx, cy + math.sin(math.pi * i / segs) * hx) for i in range(segs + 1)]
    bot = [(math.cos(math.pi + math.pi * i / segs) * hx, -cy + math.sin(math.pi + math.pi * i / segs) * hx) for i in range(segs + 1)]
    return top + bot


def _circ_pts(cx: float, cy: float, r: float, segs: int) -> list[tuple[float, float]]:
    return [(cx + math.cos(2.0 * math.pi * i / segs) * r, cy + math.sin(2.0 * math.pi * i / segs) * r) for i in range(segs)]


def _fluted_pts(cx: float, cy: float, r_outer: float, depth: float, flutes: int = 16) -> list[tuple[float, float]]:
    n = flutes * 2
    return [(cx + math.cos(2.0 * math.pi * i / n) * (r_outer if i % 2 == 0 else r_outer - depth),
             cy + math.sin(2.0 * math.pi * i / n) * (r_outer if i % 2 == 0 else r_outer - depth)) for i in range(n)]


def _uv_face(f: bmesh.types.BMFace, uv, band: str | None, scale: float = 0.42) -> None:
    nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
    for lp in f.loops:
        co = lp.vert.co
        u, v = (co.y, co.z) if (nx >= ny and nx >= nz) else ((co.x, co.z) if ny >= nz else (co.x, co.y))
        u, v = u * scale, v * scale
        if band == "lo":
            v = 0.08 + (v % 1.0) * 0.34
        elif band == "hi":
            v = 0.84 + (v % 1.0) * 0.12
        elif band == "curb":
            v = 0.52 + max(0.0, min(1.0, co.z / ISLAND_TOP_Z)) * 0.38
        lp[uv].uv = (u, v)


def _add_loft(bm, rings_pts, mat_idx: int, *, smooth=True, cap_bot=False, cap_top=False, band=None, uv_scale=0.42) -> None:
    uv = bm.loops.layers.uv.verify()
    rings = [[bm.verts.new(p) for p in rp] for rp in rings_pts]
    n = len(rings[0])
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.material_index, f.smooth = mat_idx, smooth
            _uv_face(f, uv, band, uv_scale)
    for flag, verts in ((cap_bot, list(reversed(rings[0]))), (cap_top, rings[-1])):
        if flag:
            fc = bm.faces.new(verts)
            fc.material_index, fc.smooth = mat_idx, False
            _uv_face(fc, uv, band, uv_scale)


def _add_box(bm, cx, cy, z0, z1, hx, hy, mat_idx: int, band=None, *, smooth=False, cap_bot=True, cap_top=True) -> None:
    pts = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    _add_loft(bm, [[(cx + x, cy + y, z0) for x, y in pts], [(cx + x, cy + y, z1) for x, y in pts]],
              mat_idx, smooth=smooth, cap_bot=cap_bot, cap_top=cap_top, band=band)


def _offset_poly(pts: list[tuple[float, float]], offset: float) -> list[tuple[float, float]]:
    """Outward vertex offset along averaged edge normals for CCW 2D polygons."""
    n = len(pts)
    out: list[tuple[float, float]] = []
    for i in range(n):
        p0, p1, p2 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n]
        e0x, e0y, e1x, e1y = p1[0] - p0[0], p1[1] - p0[1], p2[0] - p1[0], p2[1] - p1[1]
        l0, l1 = math.hypot(e0x, e0y) or 1.0, math.hypot(e1x, e1y) or 1.0
        nx, ny = e0y / l0 + e1y / l1, -e0x / l0 - e1x / l1
        nl = math.hypot(nx, ny) or 1.0
        out.append((p1[0] + (nx / nl) * offset, p1[1] + (ny / nl) * offset))
    return out


def _add_perimeter_band(bm, base_pts, z0, z1, off_in, off_out, mat_idx: int, band=None, *, top_inset=0.0, smooth=True) -> None:
    """Closed solid wrap-around molding strip around a rounded 2D perimeter."""
    uv = bm.loops.layers.uv.verify()
    pi, po_b, po_t = _offset_poly(base_pts, off_in), _offset_poly(base_pts, off_out), _offset_poly(base_pts, off_out - top_inset)
    ib, it = [bm.verts.new((x, y, z0)) for x, y in pi], [bm.verts.new((x, y, z1)) for x, y in pi]
    ob, ot = [bm.verts.new((x, y, z0)) for x, y in po_b], [bm.verts.new((x, y, z1)) for x, y in po_t]
    n = len(base_pts)
    for i in range(n):
        j = (i + 1) % n
        for verts, sm in (((ob[i], ob[j], ot[j], ot[i]), smooth), ((ot[i], ot[j], it[j], it[i]), False), ((ib[i], ib[j], ob[j], ob[i]), False)):
            f = bm.faces.new(verts)
            f.material_index, f.smooth = mat_idx, sm
            _uv_face(f, uv, band, 0.55)


def _finalize(name: str, bm: bmesh.types.BMesh, mats, *, ao_floor=0.74, height_floor=0.42, recalc_normals=True) -> bpy.types.Object:
    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=78)
    bake_ao_cavity_height_vcol(obj, samples=16, attr_name="Col", distance=0.80)
    soften_vcol(obj, ao_floor=ao_floor, ao_blend=0.38, curv_blend=0.28, height_floor=height_floor)
    return obj


def _build_body(body_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    # Chamfered raised pump island curb: exact 1.20 x 6.00 m, semicircular endcaps, flush top z=0.140 m
    isl_outer = _stadium_pts(ISLAND_HX, ISLAND_HY, segs=12)
    isl_top = _offset_poly(isl_outer, -ISLAND_CHAMFER_IN)
    _add_loft(bm, [[(x, y, 0.0) for x, y in isl_outer], [(x, y, ISLAND_CHAMFER_Z) for x, y in isl_outer],
                   [(x, y, ISLAND_TOP_Z) for x, y in isl_top]], 0, cap_top=True, band="curb", uv_scale=0.38)
    # Two fluted Art Deco columns at (0, +/-2.60) seated cleanly on z=0.140 m
    for cy in COL_YS:
        _add_loft(bm, [[(x, y, z) for x, y in _circ_pts(0.0, cy, r, 16)] for z, r in (
            (ISLAND_TOP_Z, 0.325), (0.215, 0.322), (0.235, 0.305), (0.285, 0.300))], 0, cap_top=True, band="hi", uv_scale=0.55)
        _add_loft(bm, [[(x, y, z) for x, y in _circ_pts(0.0, cy, r, 16)] for z, r in (
            (0.285, 0.282), (0.560, 0.280), (0.625, 0.278))], 0, band="lo", uv_scale=0.50)
        _add_loft(bm, [[(x, y, z) for x, y in _fluted_pts(0.0, cy, r, 0.018, 16)] for z, r in (
            (0.625, 0.278), (1.850, 0.270))], 0, smooth=False, band="lo", uv_scale=0.50)
        _add_loft(bm, [[(x, y, z) for x, y in _circ_pts(0.0, cy, r, 16)] for z, r in (
            (1.850, 0.272), (2.182, 0.270))], 0, band="lo", uv_scale=0.50)
        _add_loft(bm, [[(x, y, z) for x, y in _fluted_pts(0.0, cy, r, d, 16)] for z, r, d in (
            (2.182, 0.268, 0.018), (3.180, 0.258, 0.017))], 0, smooth=False, band="lo", uv_scale=0.50)
        _add_loft(bm, [[(x, y, z) for x, y in _circ_pts(0.0, cy, r, 16)] for z, r in (
            (3.180, 0.262), (3.470, 0.262), (3.550, 0.305), (3.605, 0.338), (SOFFIT_Z + 0.015, 0.355))], 0, band="lo", uv_scale=0.50)
    # Rounded-corner cantilevered canopy slab with flat soffit (z=3.65 m) & sunken concrete roof deck
    base_pts = rounded_rect_pts(CANOPY_HX, CANOPY_HY, CANOPY_R, CANOPY_SEGS)
    parapet_in = _offset_poly(base_pts, -0.260)
    _add_loft(bm, [
        [(x, y, SOFFIT_Z) for x, y in _offset_poly(base_pts, -0.028)],
        [(x, y, SOFFIT_Z + 0.032) for x, y in base_pts],
        [(x, y, FASCIA_TOP_Z - 0.055) for x, y in base_pts],
        [(x, y, FASCIA_TOP_Z) for x, y in _offset_poly(base_pts, -0.024)],
        [(x, y, PARAPET_TOP_Z) for x, y in _offset_poly(base_pts, -0.085)],
        [(x, y, PARAPET_TOP_Z) for x, y in parapet_in],
    ], 0, cap_bot=True, band="lo", uv_scale=0.32)
    _add_loft(bm, [[(x, y, PARAPET_TOP_Z) for x, y in parapet_in], [(x, y, DECK_Z) for x, y in parapet_in]],
              0, smooth=False, cap_top=True, band="hi", uv_scale=0.34)
    # Streamline Moderne central end-cap cream pilasters over column axis
    for sy in (-1.0, 1.0):
        yc = sy * CANOPY_HY
        _add_box(bm, 0.0, yc + sy * 0.012, SOFFIT_Z + 0.02, PARAPET_TOP_Z + 0.040, 0.34, 0.030, 0, "lo")
        _add_box(bm, 0.0, yc + sy * 0.016, PARAPET_TOP_Z + 0.020, PARAPET_TOP_Z + 0.068, 0.24, 0.028, 0, "lo")
    return _finalize("fuel_canopy_body", bm, [body_mat], ao_floor=0.72, height_floor=0.38)


def _build_trim(paint_mat: bpy.types.Material, chrome_mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    base_pts = rounded_rect_pts(CANOPY_HX, CANOPY_HY, CANOPY_R, CANOPY_SEGS)
    # Wrap-around Art Deco speed stripes (outer chrome hits X=+/-2.600 m exact)
    for z0, z1, off_out, mat_idx, band, inset in (
        (3.662, 3.704, 0.025, 1, None, 0.000), (3.802, 3.912, 0.022, 0, "lo", 0.000),
        (3.922, 3.950, 0.025, 1, None, 0.000), (3.960, 4.042, 0.020, 0, "hi", 0.000),
        (4.140, 4.178, 0.020, 1, None, 0.008),
    ):
        _add_perimeter_band(bm, base_pts, z0, z1, -0.008, off_out, mat_idx, band, top_inset=inset)
    # Central end-cap vertical Deco pilasters & brushed chrome speed-fins peaking at exact Y=+/-4.200, Z=4.350
    for sy in (-1.0, 1.0):
        yc = sy * CANOPY_HY
        _add_box(bm, 0.0, yc + sy * 0.030, SOFFIT_Z + 0.050, CROWN_PEAK_Z - 0.020, 0.165, 0.018, 0, "lo")
        for sx in (-1.0, 1.0):
            _add_box(bm, sx * 0.215, yc + sy * 0.026, SOFFIT_Z + 0.060, CROWN_PEAK_Z - 0.055, 0.042, 0.016, 0, "hi")
        for fx, top_z in ((0.0, CROWN_PEAK_Z), (-0.095, CROWN_PEAK_Z - 0.018), (0.095, CROWN_PEAK_Z - 0.018)):
            _add_box(bm, fx, yc + sy * 0.038, SOFFIT_Z + 0.045, top_z, 0.016, 0.012, 1)
    # Column horizontal teal/coral/chrome collar clusters matching ref-hero.jpg
    collars = (
        (0.285, 0.318, 0.308, 1, None, True, True), (0.318, 0.528, 0.292, 0, "lo", False, False),
        (0.528, 0.562, 0.304, 1, None, True, True), (1.850, 1.882, 0.296, 1, None, True, True),
        (1.882, 1.984, 0.286, 0, "lo", False, False), (1.984, 2.014, 0.298, 1, None, True, True),
        (2.014, 2.054, 0.286, 0, "hi", False, False), (2.054, 2.084, 0.298, 1, None, True, True),
        (2.084, 2.150, 0.286, 0, "lo", False, False), (2.150, 2.182, 0.296, 1, None, True, True),
        (3.180, 3.212, 0.290, 1, None, True, True), (3.212, 3.432, 0.278, 0, "lo", False, False),
        (3.432, 3.465, 0.294, 1, None, True, True), (3.550, 3.585, 0.332, 1, None, True, True),
    )
    for cy in COL_YS:
        for z0, z1, ro, mat_idx, band, cb, ct in collars:
            pts = _circ_pts(0.0, cy, ro, 14)
            _add_loft(bm, [[(x, y, z0) for x, y in pts], [(x, y, z1) for x, y in pts]],
                      mat_idx, cap_bot=cb, cap_top=ct, band=band, uv_scale=0.65)
    # Six brushed-chrome soffit downlight bezel rings framing slightly proud warm domed lenses
    uv = bm.loops.layers.uv.verify()
    for lx in LIGHT_XS:
        for ly in LIGHT_YS:
            op, ip = _circ_pts(lx, ly, LIGHT_R_OUT, 12), _circ_pts(lx, ly, LIGHT_R_IN, 12)
            ob, ot = [bm.verts.new((x, y, SOFFIT_Z - 0.024)) for x, y in op], [bm.verts.new((x, y, SOFFIT_Z + 0.002)) for x, y in op]
            ib, it = [bm.verts.new((x, y, SOFFIT_Z - 0.024)) for x, y in ip], [bm.verts.new((x, y, SOFFIT_Z + 0.002)) for x, y in ip]
            for i in range(len(op)):
                j = (i + 1) % len(op)
                for verts in ((ob[i], ob[j], ot[j], ot[i]), (ib[j], ib[i], it[i], it[j]), (ib[i], ib[j], ob[j], ob[i])):
                    f = bm.faces.new(verts)
                    f.material_index, f.smooth = 1, True
                    _uv_face(f, uv, None, 0.85)
    return _finalize("fuel_canopy_trim", bm, [paint_mat, chrome_mat], ao_floor=0.78, height_floor=0.45)


def _build_lights(lights_mat: bpy.types.Material) -> bpy.types.Object:
    bm, segs = bmesh.new(), 12
    uv = bm.loops.layers.uv.verify()
    for lx in LIGHT_XS:
        for ly in LIGHT_YS:
            top = [bm.verts.new((x, y, SOFFIT_Z - 0.004)) for x, y in _circ_pts(lx, ly, LIGHT_R_IN, segs)]
            skirt = [bm.verts.new((x, y, LIGHT_SKIRT_Z)) for x, y in _circ_pts(lx, ly, LIGHT_R_IN * 0.90, segs)]
            mid = [bm.verts.new((x, y, LIGHT_MID_Z)) for x, y in _circ_pts(lx, ly, LIGHT_R_IN * 0.56, segs)]
            ctr = bm.verts.new((lx, ly, LIGHT_CTR_Z))
            for i in range(segs):
                j = (i + 1) % segs
                faces = (
                    bm.faces.new((top[j], top[i], skirt[i], skirt[j])),
                    bm.faces.new((skirt[j], skirt[i], mid[i], mid[j])),
                    bm.faces.new((mid[j], mid[i], ctr)),
                )
                for f in faces:
                    f.material_index, f.smooth = 0, True
                    f.normal_update()
                    if f.normal.z > 0.0:
                        f.normal_flip()
                    for lp in f.loops:
                        co = lp.vert.co
                        lp[uv].uv = (0.5 + (co.x - lx) / (LIGHT_R_IN * 2.1), 0.5 + (co.y - ly) / (LIGHT_R_IN * 2.1))
    return _finalize("fuel_canopy_lights", bm, [lights_mat], ao_floor=0.88, height_floor=0.72, recalc_normals=False)


def build_fuel_canopy(out_dir: str) -> None:
    """Build and export ``<out_dir>/fuel_canopy.glb``."""
    clear_scene()
    body = _build_body(_build_body_mat())
    trim = _build_trim(_build_trim_paint_mat(), _build_chrome_mat())
    lights = _build_lights(_build_lights_mat())
    objs = [body, trim, lights]
    reground_z0(objs)
    drop_unused_images()
    out_path = os.path.join(out_dir, "fuel_canopy.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    bmin, bmax = world_bounds(objs)
    print(f"FUEL_CANOPY | objs={[o.name for o in objs]} | mats={len(bpy.data.materials)} | "
          f"tris={sum(tri_count(o) for o in objs)} (body={tri_count(body)}, trim={tri_count(trim)}, lights={tri_count(lights)}) | "
          f"dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | "
          f"minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build fuel_canopy.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return p.parse_args(argv)


if __name__ == "__main__":
    build_fuel_canopy(os.path.abspath(_parse_args().out_dir))
