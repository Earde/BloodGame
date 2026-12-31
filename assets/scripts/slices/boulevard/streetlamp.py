"""Blender 5.3 builder for the Vice Coast Art Deco streetlamp (streetlamp.glb).

Imports CC0 Poly Haven ``street_lamp_01_1k.gltf``, keeps the fluted cast-iron
column and stepped pedestal (scaled uniformly so the column neck sits at 3.85 m),
slices off the Victorian crossbars and hex lantern cage above z >= 3.85 m, crowns
the neck with a stepped Art Deco rubbed-bronze collar, fluted frosted ivory
coastal globe (``lamp_globe``), and subtle Art Deco top finial to 4.75 m total.
Re-tints the pole atlas to Vice Coast oxidized teal patina + rubbed bronze
(with ``flip_y=True`` intact) and wires hard ARM ``occlusionTexture``.
"""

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

from lib.arm_materials import make_arm_pbr_mat, pack_jpeg_image
from lib.blender_utils import (  # noqa: E402
    SOURCES_DIR,
    apply_bevel_and_weighted_normals,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    drop_unused_images,
    export_glb,
    export_lod1_glb,
    hex_to_linear,
    reground_z0,
    tri_count,
    world_bounds,
)
from lib.pbr_materials import (  # noqa: E402
    clean_weld_and_normals,
    ensure_node_tree,
    make_pbr_mat,
    wire_gltf_occlusion,
)
from lib.texture_utils import hex_rgb_srgb, load_image_np  # noqa: E402

SOURCE_DIR = os.path.join(SOURCES_DIR, "street_lamp_01")
SOURCE_GLTF = os.path.join(SOURCE_DIR, "street_lamp_01_1k.gltf")
SOURCE_TEX_DIR = os.path.join(SOURCE_DIR, "textures")

# Scale source so the fluted shaft neck just below the Victorian crossbar (3.18 m at 4.75 m height)
# lands cleanly at NECK_CUT_Z = 3.85 m, yielding a ~0.44 m pedestal width matching ref-detail.jpg.
SOURCE_CUT_REF_Z = 3.18 / 4.75
NECK_CUT_Z = 3.85
TARGET_HEIGHT_M = 4.75
TOTAL_TRI_BUDGET = 2400
POLE_TARGET_TRIS = 1220
TEX_DIM = 512

SRGB_MIN = 42.0 / 255.0
SRGB_MAX = 230.0 / 255.0
AO_MIN = 0.24

# Unused right-hand UV cells of street_lamp_01 (below cut z <= 3.85 m):
# top-right = rubbed bronze (collar/finial), mid-right = teal patina w/ bronze wear (plinth).
BRONZE_UV_MIN = 0.76
BRONZE_UV_MAX = 0.98
PLINTH_UV_BOX = (0.76, 0.52, 0.98, 0.72)

# Stepped octagonal Art Deco plinth flange (z, radius) seating the CC0 pedestal flush on the curb.
PLINTH_PROFILE: tuple[tuple[float, float], ...] = (
    (0.000, 0.305),
    (0.048, 0.305),
    (0.068, 0.278),
    (0.118, 0.272),
    (0.148, 0.228),
    (0.175, 0.205),
)

# Stepped Art Deco collar (z, radius) crowning the cut fluted neck at z = 3.85 m.
COLLAR_PROFILE: tuple[tuple[float, float], ...] = (
    (3.790, 0.062),
    (3.805, 0.096),
    (3.845, 0.094),
    (3.860, 0.078),
    (3.902, 0.118),
    (3.938, 0.108),
    (3.998, 0.162),
    (4.036, 0.168),
    (4.058, 0.138),
)

# Subtle Art Deco top finial (z, radius) capping the fluted globe up to 4.750 m.
FINIAL_PROFILE: tuple[tuple[float, float], ...] = (
    (4.560, 0.084),
    (4.576, 0.096),
    (4.602, 0.078),
    (4.626, 0.046),
    (4.668, 0.026),
    (4.750, 0.002),
)

# Fluted/ribbed frosted Art Deco coastal globe profile (z, base_radius) seated in collar & finial.
GLOBE_PROFILE: tuple[tuple[float, float], ...] = (
    (4.032, 0.136),
    (4.098, 0.178),
    (4.190, 0.218),
    (4.295, 0.238),
    (4.400, 0.226),
    (4.482, 0.184),
    (4.548, 0.122),
    (4.588, 0.074),
    (4.608, 0.046),
)


def _build_lathe_part(
    name: str,
    profile: tuple[tuple[float, float], ...],
    radial_segs: int,
    *,
    phase_rad: float = 0.0,
    flute_count: int = 0,
    flute_amp: float = 0.0,
    cap_top: bool = False,
    cap_bottom: bool = False,
    uv_box: tuple[float, float, float, float] = (0.0, 0.0, 1.0, 1.0),
) -> bpy.types.Object:
    """Create a smooth lathe mesh with optional sinusoidal vertical Art Deco fluting."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    u0, v0, u1, v1 = uv_box
    n_rings = len(profile)
    rings: list[list[bmesh.types.BMVert]] = []

    for ri, (z, base_r) in enumerate(profile):
        t = ri / float(max(1, n_rings - 1))
        taper = math.sin(math.pi * t) ** 0.85 if flute_count > 0 else 0.0
        ring: list[bmesh.types.BMVert] = []
        for si in range(radial_segs):
            ang = phase_rad + (2.0 * math.pi * si) / radial_segs
            mod = 1.0 + flute_amp * taper * math.cos(flute_count * ang) if flute_count > 0 else 1.0
            r = base_r * mod
            ring.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z)))
        rings.append(ring)

    def _set_uv(face: bmesh.types.BMFace, u_a: float, u_b: float, v_a: float, v_b: float) -> None:
        uvs = (
            (u0 + (u1 - u0) * u_a, v0 + (v1 - v0) * v_a),
            (u0 + (u1 - u0) * u_b, v0 + (v1 - v0) * v_a),
            (u0 + (u1 - u0) * u_b, v0 + (v1 - v0) * v_b),
            (u0 + (u1 - u0) * u_a, v0 + (v1 - v0) * v_b),
        )
        for loop, uv in zip(face.loops, uvs):
            loop[uv_layer].uv = uv

    for ri in range(n_rings - 1):
        v_a = ri / float(max(1, n_rings - 1))
        v_b = (ri + 1) / float(max(1, n_rings - 1))
        for si in range(radial_segs):
            sn = (si + 1) % radial_segs
            face = bm.faces.new((rings[ri][si], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][si]))
            face.smooth = True
            _set_uv(face, si / radial_segs, (si + 1) / radial_segs, v_a, v_b)

    if cap_bottom:
        c = bm.verts.new((0.0, 0.0, profile[0][0]))
        for si in range(radial_segs):
            sn = (si + 1) % radial_segs
            f = bm.faces.new((c, rings[0][sn], rings[0][si]))
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = ((u0 + u1) * 0.5, v0 + (v1 - v0) * 0.05)

    if cap_top:
        c = bm.verts.new((0.0, 0.0, profile[-1][0]))
        for si in range(radial_segs):
            sn = (si + 1) % radial_segs
            f = bm.faces.new((c, rings[-1][si], rings[-1][sn]))
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = ((u0 + u1) * 0.5, v1 - (v1 - v0) * 0.05)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _build_retinted_pole_maps() -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image]:
    """Re-tint Poly Haven maps to oxidized Art Deco teal patina + rubbed bronze, plus bronze swatch."""
    diff_path = os.path.join(SOURCE_TEX_DIR, "street_lamp_01_diff_1k.jpg")
    arm_path = os.path.join(SOURCE_TEX_DIR, "street_lamp_01_arm_1k.jpg")
    nor_path = os.path.join(SOURCE_TEX_DIR, "street_lamp_01_nor_gl_1k.jpg")

    diff = load_image_np(diff_path, colorspace="sRGB", scale_dim=TEX_DIM, channels=3)
    arm = load_image_np(arm_path, colorspace="Non-Color", scale_dim=TEX_DIM, channels=3)
    nor = load_image_np(nor_path, colorspace="Non-Color", scale_dim=TEX_DIM, channels=3)

    teal_main = hex_rgb_srgb("#418986")
    teal_deep = hex_rgb_srgb("#2e6867")
    bronze_aged = hex_rgb_srgb("#8c6e4e")
    rust_warm = hex_rgb_srgb("#78563a")

    lum = 0.2126 * diff[:, :, 0] + 0.7152 * diff[:, :, 1] + 0.0722 * diff[:, :, 2]
    ao_raw = arm[:, :, 0]
    rough_raw = arm[:, :, 1]
    metal_raw = arm[:, :, 2]

    valid_mask = lum > 0.06
    if np.any(valid_mask):
        p10 = float(np.percentile(lum[valid_mask], 10))
        p50 = float(np.percentile(lum[valid_mask], 50))
        p92 = float(np.percentile(lum[valid_mask], 92))
    else:
        p10, p50, p92 = 0.12, 0.22, 0.42
    lum_norm = np.clip((lum - p10) / max(0.08, p92 - p10), 0.0, 1.0)

    warmth = np.clip(((diff[:, :, 0] - diff[:, :, 2]) - 0.015) / 0.09, 0.0, 1.0)
    crevice_wear = np.clip((0.55 - ao_raw) / 0.45, 0.0, 1.0)
    edge_bronze = np.clip((lum_norm - 0.70) / 0.30, 0.0, 1.0) * 0.48
    bronze_mask = np.clip(warmth * 0.78 + edge_bronze + crevice_wear * 0.30, 0.0, 1.0)

    teal_grad = teal_deep[None, None, :] * (1.0 - lum_norm[:, :, None]) + teal_main[None, None, :] * lum_norm[:, :, None]
    bronze_grad = rust_warm[None, None, :] * (1.0 - lum_norm[:, :, None]) + bronze_aged[None, None, :] * lum_norm[:, :, None]
    tinted = teal_grad * (1.0 - bronze_mask[:, :, None]) + bronze_grad * bronze_mask[:, :, None]

    detail_gain = np.clip(0.78 + 0.48 * lum_norm, 0.68, 1.24)
    rel_detail = np.clip(lum / max(1e-4, p50), 0.74, 1.32)
    diff_out = np.clip(tinted * (detail_gain[:, :, None] * (0.80 + 0.20 * rel_detail[:, :, None])), SRGB_MIN, SRGB_MAX)

    ao_out = np.clip(ao_raw, AO_MIN, 1.0)
    rough_teal = np.clip(0.42 + (rough_raw - 0.25) * 0.45, 0.38, 0.78)
    rough_bronze = np.clip(0.24 + (rough_raw - 0.20) * 0.36, 0.22, 0.54)
    rough_out = np.clip(rough_teal * (1.0 - bronze_mask) + rough_bronze * bronze_mask, 0.22, 0.82)
    metal_teal = np.clip(0.18 + metal_raw * 0.30, 0.14, 0.48)
    metal_bronze = np.clip(0.54 + metal_raw * 0.30, 0.44, 0.84)
    metal_out = np.clip(metal_teal * (1.0 - bronze_mask) + metal_bronze * bronze_mask, 0.14, 0.84)
    arm_out = np.stack((ao_out, rough_out, metal_out), axis=-1)
    nor_out = nor.copy()

    # Paint a rubbed Art Deco bronze + subtle patina grain swatch in the unused top-right UV quadrant.
    x0, x1 = int(0.75 * TEX_DIM), TEX_DIM
    y0, y1 = int(0.75 * TEX_DIM), TEX_DIM
    sw_h, sw_w = y1 - y0, x1 - x0
    yy = np.linspace(0.0, 1.0, sw_h, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, sw_w, dtype=np.float32)[None, :]
    brushed = 0.5 + 0.25 * np.sin(xx * math.pi * 14.0) + 0.25 * np.sin(yy * math.pi * 18.0 + xx * 3.0)
    step_ao = np.clip(0.76 + 0.24 * np.abs(np.sin(yy * math.pi * 3.0)), 0.70, 1.0)
    patina_hint = np.clip(0.22 * (1.0 - step_ao) * 4.0, 0.0, 0.24)
    bronze_tex = bronze_aged[None, None, :] * (0.86 + 0.20 * brushed[:, :, None]) * step_ao[:, :, None]
    diff_out[y0:y1, x0:x1] = np.clip(
        bronze_tex * (1.0 - patina_hint[:, :, None]) + teal_deep[None, None, :] * patina_hint[:, :, None],
        SRGB_MIN,
        SRGB_MAX,
    )
    arm_out[y0:y1, x0:x1, 0] = np.clip(0.68 + 0.30 * step_ao, AO_MIN, 1.0)
    arm_out[y0:y1, x0:x1, 1] = np.clip(0.28 + 0.14 * (1.0 - brushed), 0.22, 0.48)
    arm_out[y0:y1, x0:x1, 2] = np.clip(0.76 - 0.30 * patina_hint, 0.52, 0.86)
    nor_out[y0:y1, x0:x1] = np.array([0.5, 0.5, 1.0], dtype=np.float32)

    # Oxidized teal-patina swatch with subtle rubbed-bronze bevel edges for the octagonal plinth.
    py0, py1 = int(0.50 * TEX_DIM), int(0.74 * TEX_DIM)
    ph, pw = py1 - py0, x1 - x0
    pyy = np.linspace(0.0, 1.0, ph, dtype=np.float32)[:, None]
    pxx = np.linspace(0.0, 1.0, pw, dtype=np.float32)[None, :]
    p_grain = 0.5 + 0.25 * np.sin(pxx * math.pi * 12.0) + 0.25 * np.cos(pyy * math.pi * 10.0 + pxx * 4.0)
    p_wear = np.clip(np.exp(-((pyy - 0.24) / 0.12) ** 2) * 0.45 + np.exp(-((pyy - 0.72) / 0.10) ** 2) * 0.35, 0.0, 0.55)
    p_base = teal_deep[None, None, :] * (0.78 + 0.36 * p_grain[:, :, None]) * (1.0 - p_wear[:, :, None]) + bronze_aged[None, None, :] * p_wear[:, :, None]
    diff_out[py0:py1, x0:x1] = np.clip(p_base * (0.88 + 0.16 * pyy[:, :, None]), SRGB_MIN, SRGB_MAX)
    arm_out[py0:py1, x0:x1, 0] = np.clip(0.55 + 0.38 * pyy, AO_MIN, 1.0)
    arm_out[py0:py1, x0:x1, 1] = np.clip(0.58 - 0.20 * p_wear + 0.10 * (1.0 - p_grain), 0.32, 0.78)
    arm_out[py0:py1, x0:x1, 2] = np.clip(0.26 + 0.40 * p_wear, 0.18, 0.72)
    nor_out[py0:py1, x0:x1] = np.array([0.5, 0.5, 1.0], dtype=np.float32)

    diff_img = pack_jpeg_image("lamp_pole_diff", diff_out, colorspace="sRGB", quality=86)
    arm_img = pack_jpeg_image("lamp_pole_arm", arm_out, colorspace="Non-Color", quality=90)
    nor_img = pack_jpeg_image("lamp_pole_nor_gl", nor_out, colorspace="Non-Color", quality=90)
    return diff_img, arm_img, nor_img


def _make_pole_material() -> bpy.types.Material:
    diff_img, arm_img, nor_img = _build_retinted_pole_maps()
    return make_arm_pbr_mat("lamp_pole_mat", diff_img, arm_img, nor_img, normal_strength=1.05, double_sided=True)


def _clear_vcols(obj: bpy.types.Object) -> None:
    while len(obj.data.color_attributes) > 0:
        obj.data.color_attributes.remove(obj.data.color_attributes[0])


def build_streetlamp(out_dir: str) -> None:
    """Build and export ``streetlamp.glb`` into ``out_dir``."""
    if not os.path.exists(SOURCE_GLTF):
        raise FileNotFoundError(f"Missing source streetlamp glTF: {SOURCE_GLTF}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLTF)

    src_meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not src_meshes:
        raise RuntimeError("No meshes imported from street_lamp_01_1k.gltf")
    src = src_meshes[0]
    bpy.ops.object.select_all(action="DESELECT")
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")

    pole_obj: bpy.types.Object | None = None
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
            continue
        mat_names = " ".join(m.name.lower() for m in obj.data.materials if m is not None)
        if "glass" in mat_names or "bulb" in mat_names:
            bpy.data.objects.remove(obj, do_unlink=True)
        else:
            pole_obj = obj

    if pole_obj is None:
        raise RuntimeError("Failed to locate pole mesh in street_lamp_01_1k.gltf")

    apply_transform_and_unparent([pole_obj])

    # Center XY, ground Z=0, and uniformly scale so the neck just below the crossbars reaches 3.85 m.
    bmin, bmax = world_bounds([pole_obj])
    orig_h = max(1e-5, bmax[2] - bmin[2])
    scale = NECK_CUT_Z / (orig_h * SOURCE_CUT_REF_Z)
    cx = (bmin[0] + bmax[0]) * 0.5
    cy = (bmin[1] + bmax[1]) * 0.5
    xf = mathutils.Matrix.Scale(scale, 4) @ mathutils.Matrix.Translation((-cx, -cy, -bmin[2]))
    pole_obj.data.transform(xf)
    pole_obj.data.update()

    # Slice off Victorian crossbars and lantern cage above z >= 3.85 m, then weld & decimate.
    clean_weld_and_normals(
        pole_obj,
        merge_dist=1e-4,
        delete_faces_pred=lambda f: f.calc_center_median().z >= NECK_CUT_Z - 0.005,
    )
    decimate_object(pole_obj, POLE_TARGET_TRIS, preserve_sharp=False)
    apply_bevel_and_weighted_normals(pole_obj, width=0.0, weight=60)

    # Cap cut neck inside stepped Art Deco bronze collar, plinth flange, and top finial.
    bronze_uv = (BRONZE_UV_MIN, BRONZE_UV_MIN, BRONZE_UV_MAX, BRONZE_UV_MAX)
    plinth_obj = _build_lathe_part(
        "lamp_plinth", PLINTH_PROFILE, radial_segs=8, phase_rad=math.pi / 8.0,
        cap_bottom=True, cap_top=False, uv_box=PLINTH_UV_BOX,
    )
    collar_obj = _build_lathe_part("lamp_collar", COLLAR_PROFILE, radial_segs=20, cap_bottom=True, cap_top=True, uv_box=bronze_uv)
    finial_obj = _build_lathe_part("lamp_finial", FINIAL_PROFILE, radial_segs=16, cap_bottom=True, cap_top=True, uv_box=bronze_uv)

    # Align UV layer name so joining pole + plinth + collar + finial preserves one TEXCOORD_0 channel.
    pole_uv_name = pole_obj.data.uv_layers.active.name if pole_obj.data.uv_layers.active else "UVMap"
    for part in (plinth_obj, collar_obj, finial_obj):
        if part.data.uv_layers:
            part.data.uv_layers[0].name = pole_uv_name

    # Join plinth, collar, and finial directly into lamp_pole so runtime keeps 1 draw call.
    bpy.ops.object.select_all(action="DESELECT")
    for part in (pole_obj, plinth_obj, collar_obj, finial_obj):
        part.select_set(True)
    bpy.context.view_layer.objects.active = pole_obj
    bpy.ops.object.join()
    apply_bevel_and_weighted_normals(pole_obj, width=0.0, weight=60)

    # Sculpt fluted/ribbed frosted Art Deco coastal globe seated inside the collar & finial.
    globe_obj = _build_lathe_part(
        "lamp_globe",
        GLOBE_PROFILE,
        radial_segs=32,
        flute_count=8,
        flute_amp=0.032,
        cap_bottom=False,
        cap_top=False,
    )
    apply_bevel_and_weighted_normals(globe_obj, width=0.0, weight=60)

    reground_z0([pole_obj, globe_obj])

    # Safety clamp if total tris exceed the strict 2,400-tri target.
    if tri_count(pole_obj) + tri_count(globe_obj) > TOTAL_TRI_BUDGET:
        raise RuntimeError(
            f"streetlamp exceeds {TOTAL_TRI_BUDGET} tris: "
            f"pole={tri_count(pole_obj)}, globe={tri_count(globe_obj)}"
        )

    pole_obj.name = "lamp_pole"
    pole_obj.data.name = "lamp_pole"
    _clear_vcols(pole_obj)
    pole_mat = _make_pole_material()
    pole_obj.data.materials.clear()
    pole_obj.data.materials.append(pole_mat)

    globe_obj.name = "lamp_globe"
    globe_obj.data.name = "lamp_globe"
    _clear_vcols(globe_obj)
    globe_mat = make_pbr_mat(
        "lamp_globe_mat",
        color=hex_to_linear("#e2d7c2"),
        roughness=0.16,
        metallic=0.0,
        emission_strength=0.0,
        coat_weight=1.0,
        coat_roughness=0.06,
        ior=1.52,
        specular_ior_level=0.72,
    )
    globe_mat.use_backface_culling = False
    globe_obj.data.materials.clear()
    globe_obj.data.materials.append(globe_mat)

    for img in list(bpy.data.images):
        if img.name not in {"lamp_pole_diff", "lamp_pole_arm", "lamp_pole_nor_gl"}:
            if img.users == 0 or "street_lamp_01" in img.name.lower():
                bpy.data.images.remove(img)
    drop_unused_images()

    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "streetlamp.glb")
    export_glb(out_path, textures_max=True, export_vertex_color="NONE")
    lod1_path = export_lod1_glb(out_path, ratio=0.35, min_tris=60)
    if lod1_path and os.path.exists(lod1_path):
        import json, re, struct
        b = open(lod1_path, "rb").read()
        jl = struct.unpack_from("<I", b, 12)[0]
        j = json.loads(b[20 : 20 + jl].decode("utf-8"))
        for k in ("nodes", "meshes"):
            for it in j.get(k, ()):
                if "name" in it: it["name"] = re.sub(r"\.\d{3}$", "", it["name"])
        jb = json.dumps(j, separators=(",", ":")).encode("utf-8")
        jb += b" " * ((4 - len(jb) % 4) % 4)
        rest = b[20 + jl :]
        open(lod1_path, "wb").write(struct.pack("<III", 0x46546C67, 2, 20 + len(jb) + len(rest)) + struct.pack("<II", len(jb), 0x4E4F534A) + jb + rest)

    size = os.path.getsize(out_path)
    p_tris = tri_count(pole_obj)
    g_tris = tri_count(globe_obj)
    bmin, bmax = world_bounds([pole_obj, globe_obj])
    print(
        f"EXPORTED streetlamp.glb | {size:,} bytes | {p_tris + g_tris:,} tris "
        f"(pole={p_tris:,}, globe={g_tris:,}) | "
        f"min={[round(x, 4) for x in bmin]} max={[round(x, 4) for x in bmax]}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build streetlamp.glb from Poly Haven street_lamp_01")
    parser.add_argument(
        "--out-dir",
        default=os.path.join(_SCRIPTS_DIR, "..", "..", "web", "public", "assets"),
        help="Output directory for streetlamp.glb",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_streetlamp(os.path.abspath(args.out_dir))
