"""Blender 5.3 L0 rebuild for the Vice Coast cast-iron fire hydrant (fire_hydrant.glb)."""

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

from lib.arm_materials import pack_jpeg_image, soften_vcol
from lib.blender_utils import (
    apply_box_uv, bake_ao_cavity_height_vcol, clear_scene, drop_unused_images,
    export_glb, export_lod1_glb, reground_z0, tri_count, world_bounds,
)
from slices.boulevard.fire_hydrant_materials import build_hydrant_materials
from slices.boulevard.fire_hydrant_parts import _add_lathe, _add_prism_beveled, _add_side_chain

TARGET_HEIGHT_M = 0.84
MIN_TRIS = 2100
MAT_IDX_CRIMSON = 0
MAT_IDX_GUNMETAL = 1


def _add_fluted_barrel(bm: bmesh.types.BMesh) -> None:
    """Stout lower cast-iron barrel (``z = 0.048..0.340 m``) with 8 subtle raised vertical ribs."""
    # 24 radial segments = 8 clean flutes (3 segs per flute pitch).
    def flute_r(r: float, z: float, ang: float) -> float:
        if z < 0.088 or z > 0.312:
            return r
        # Smooth fade-in/out near base & mid collar so flutes die cleanly into fillets.
        t_lo = min(1.0, (z - 0.088) / 0.022)
        t_hi = min(1.0, (0.312 - z) / 0.022)
        env = t_lo * t_hi
        # Cosine^2 ridge gives 8 crisp stout rounded vertical cast-iron flutes matching ref-detail.jpg.
        wave = max(0.0, math.cos(8.0 * ang * 0.5)) ** 2
        return r + 0.024 * env * wave

    profile = [
        (0.132, 0.046),
        (0.115, 0.088),
        (0.113, 0.200),
        (0.115, 0.312),
        (0.132, 0.346),
    ]
    _add_lathe(bm, profile, segs=24, mat_idx=MAT_IDX_CRIMSON, radius_fn=flute_r, smooth=True)


def _add_base_flange(bm: bmesh.types.BMesh) -> None:
    """Wide octagonal bolted base flange (``r ~ 0.168 m``, ``h = 0.048 m``) + 8 gunmetal hex bolts."""
    flange_profile = [
        (0.175, 0.000),
        (0.174, 0.022),
        (0.168, 0.036),
        (0.162, 0.044),
        (0.128, 0.048),
    ]
    _add_lathe(
        bm,
        flange_profile,
        segs=8,
        mat_idx=MAT_IDX_CRIMSON,
        rot_offset=math.pi / 8.0,  # Flat edges aligned with cardinal X/Y axes like ref-detail.jpg
        cap_bottom=True,
        cap_top=False,
        smooth=False,
    )
    # 8 bare gunmetal hex bolts/nuts centered near each octagonal corner.
    bolt_r = 0.141
    for i in range(8):
        ang = math.pi / 8.0 + (2.0 * math.pi * i) / 8.0
        bx = math.cos(ang) * bolt_r
        by = math.sin(ang) * bolt_r
        _add_prism_beveled(
            bm,
            (bx, by, 0.044),
            sides=6,
            radius=0.0150,
            height=0.012,
            bevel=0.0,
            mat_idx=MAT_IDX_GUNMETAL,
            rot_z=ang,
            cap_bottom=False,
        )


def _add_upper_body(bm: bmesh.types.BMesh) -> None:
    """Stepped mid collar, stout upper nozzle barrel, lower bolted flange lip & bottom hex nuts."""
    profile = [
        # Mid collar ring
        (0.132, 0.344),
        (0.135, 0.362),
        (0.112, 0.388),
        # Upper nozzle barrel (stout gentle cast-iron curve)
        (0.114, 0.490),
        (0.114, 0.590),
        # Lower lip of upper bolted flange (split cleanly at z = 0.625 m)
        (0.151, 0.608),
        (0.151, 0.622),
        (0.143, 0.625),
    ]
    _add_lathe(bm, profile, segs=18, mat_idx=MAT_IDX_CRIMSON, cap_bottom=False, cap_top=True, smooth=True)

    # 8 bare gunmetal hex nuts facing -Z beneath the lower flange lip.
    bolt_r = 0.133
    for i in range(8):
        ang = math.pi / 8.0 + (2.0 * math.pi * i) / 8.0
        bx = math.cos(ang) * bolt_r
        by = math.sin(ang) * bolt_r
        xf_down = mathutils.Matrix.Translation((bx, by, 0.608)) @ mathutils.Matrix.Rotation(math.pi, 4, "X")
        _add_prism_beveled(
            bm,
            (0.0, 0.0, 0.0),
            sides=6,
            radius=0.0120,
            height=0.010,
            bevel=0.0,
            mat_idx=MAT_IDX_GUNMETAL,
            rot_z=ang,
            xf=xf_down,
            cap_bottom=False,
        )


def _add_bonnet(bm: bmesh.types.BMesh) -> None:
    """Upper bonnet flange lip, upper hex bolts, ribbed dome bonnet, collar & pentagon nut (z >= 0.626 m)."""
    profile = [
        # Upper lip of bonnet flange (clean break above gasket seam, z >= 0.626 m)
        (0.143, 0.626),
        (0.150, 0.634),
        (0.147, 0.650),
        (0.120, 0.658),
        # Smooth muscular dome bonnet (extra meridian ring for crisp curved highlights)
        (0.118, 0.680),
        (0.110, 0.712),
        (0.092, 0.742),
        (0.068, 0.764),
        (0.044, 0.778),
    ]
    _add_lathe(bm, profile, segs=18, mat_idx=MAT_IDX_CRIMSON, cap_bottom=True, cap_top=False, smooth=True)

    # 8 crisp radial stiffening ribs hugging the dome bonnet (matches ref-detail.jpg).
    rib_pts = [
        (0.120, 0.662, 0.004),
        (0.122, 0.694, 0.011),
        (0.105, 0.734, 0.010),
        (0.072, 0.764, 0.004),
    ]
    for i in range(8):
        ang = (2.0 * math.pi * i) / 8.0
        cos_a, sin_a = math.cos(ang), math.sin(ang)
        tan_x, tan_y = -sin_a, cos_a
        rings = []
        for r_base, z, h_out in rib_pts:
            half_w = 0.0105 if h_out > 0.006 else 0.007
            p_l = mathutils.Vector((cos_a * (r_base - 0.004) - tan_x * half_w, sin_a * (r_base - 0.004) - tan_y * half_w, z))
            p_c = mathutils.Vector((cos_a * (r_base + h_out), sin_a * (r_base + h_out), z))
            p_r = mathutils.Vector((cos_a * (r_base - 0.004) + tan_x * half_w, sin_a * (r_base - 0.004) + tan_y * half_w, z))
            rings.append((bm.verts.new(p_l), bm.verts.new(p_c), bm.verts.new(p_r)))
        for s in range(len(rings) - 1):
            a0, a1, a2 = rings[s]
            b0, b1, b2 = rings[s + 1]
            for quad in ((a0, a1, b1, b0), (a1, a2, b2, b1)):
                f = bm.faces.new(quad)
                f.material_index = MAT_IDX_CRIMSON
                f.smooth = True

    # 8 bare gunmetal hex bolt heads atop the upper bonnet flange.
    bolt_r = 0.133
    for i in range(8):
        ang = math.pi / 8.0 + (2.0 * math.pi * i) / 8.0
        bx = math.cos(ang) * bolt_r
        by = math.sin(ang) * bolt_r
        _add_prism_beveled(
            bm,
            (bx, by, 0.648),
            sides=6,
            radius=0.0128,
            height=0.012,
            bevel=0.0,
            mat_idx=MAT_IDX_GUNMETAL,
            rot_z=ang,
            cap_bottom=False,
        )

    # Bare gunmetal stepped operating nut collar (creates crisp metallic contrast at crown).
    collar_profile = [
        (0.046, 0.776),
        (0.045, 0.793),
        (0.034, 0.806),
    ]
    _add_lathe(bm, collar_profile, segs=12, mat_idx=MAT_IDX_GUNMETAL, cap_top=True, smooth=True)

    # Crisp crimson pentagon operating nut rising to h = 0.840 m.
    _add_prism_beveled(
        bm,
        (0.0, 0.0, 0.806),
        sides=5,
        radius=0.027,
        height=0.034,
        bevel=0.004,
        mat_idx=MAT_IDX_CRIMSON,
        rot_z=math.pi * 0.1,
        cap_bottom=False,
    )


def _add_nozzle(
    bm: bmesh.types.BMesh,
    direction: tuple[float, float, float],
    z_center: float,
    neck_r: float,
    boss_r: float,
    cap_r: float,
    out_reach: float,
    nut_r: float,
    nut_len: float,
    segs: int,
) -> tuple[mathutils.Vector, mathutils.Vector]:
    """Build a crisp proportional flanged nozzle + pentagon wrench cap along ``direction``.

    Returns ``(cap_nut_anchor, neck_lug_anchor)`` in world space for chain attachment.
    """
    fwd = mathutils.Vector(direction).normalized()
    quat = mathutils.Vector((0.0, 0.0, 1.0)).rotation_difference(fwd)
    xf = mathutils.Matrix.Translation((0.0, 0.0, z_center)) @ quat.to_matrix().to_4x4()

    # Profile along local +Z from deep inside upper barrel outward to capped face.
    y_boss = 0.104
    y_neck_end = out_reach - 0.032
    y_cap_lip = out_reach - 0.026
    y_cap_front = out_reach
    profile = [
        (boss_r, 0.092),
        (boss_r, y_boss + 0.014),
        (neck_r, y_boss + 0.018),
        (neck_r, y_neck_end),
        (cap_r, y_cap_lip),
        (cap_r, y_cap_front - 0.008),
        (cap_r - 0.014, y_cap_front),
    ]
    _add_lathe(bm, profile, segs=segs, mat_idx=MAT_IDX_CRIMSON, cap_top=True, smooth=True, xf=xf)

    # Small bare gunmetal collar washer right under the pentagon cap nut for sharp material breakup.
    _add_lathe(
        bm,
        [(nut_r + 0.006, y_cap_front - 0.001), (nut_r + 0.005, y_cap_front + 0.005)],
        segs=6,
        mat_idx=MAT_IDX_GUNMETAL,
        cap_top=True,
        smooth=False,
        xf=xf,
    )

    # Crisp beveled pentagon wrench nut.
    _add_prism_beveled(
        bm,
        (0.0, 0.0, y_cap_front + 0.004),
        sides=5,
        radius=nut_r,
        height=nut_len,
        bevel=0.0032,
        mat_idx=MAT_IDX_CRIMSON,
        rot_z=math.pi * 0.1,
        xf=xf,
        cap_bottom=False,
    )

    cap_anchor = xf @ mathutils.Vector((0.0, 0.0, y_cap_front + 0.008))
    return cap_anchor, fwd


def _finalize_hydrant_part(
    name: str,
    bm: bmesh.types.BMesh,
    mat_crimson: bpy.types.Material,
    mat_gunmetal: bpy.types.Material,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uv(bm, scale=2.2, layer_name="UVMap")

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat_crimson)
    obj.data.materials.append(mat_gunmetal)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    obj.data.update()

    # Weighted area normals keep the dome bonnet, fluted barrel & crisp flange chamfers clean under AgX.
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    wn = obj.modifiers.new(name="WeightedNorm", type="WEIGHTED_NORMAL")
    wn.mode = "FACE_AREA"
    wn.weight = 60
    wn.thresh = 0.01
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    obj.data.update()
    return obj


def _build_hydrant_meshes(
    mat_crimson: bpy.types.Material, mat_gunmetal: bpy.types.Material
) -> tuple[bpy.types.Object, bpy.types.Object]:
    bm_body = bmesh.new()
    _add_base_flange(bm_body)
    _add_fluted_barrel(bm_body)
    _add_upper_body(bm_body)

    # 3 proportional nozzles at z = 0.490 m:
    # - Front pumper nozzle facing Blender +Y (glTF -Z) -> radius 0.068 m (cap 0.078 m < barrel 0.113 m!)
    _add_nozzle(
        bm_body,
        direction=(0.0, 1.0, 0.0),
        z_center=0.490,
        neck_r=0.068,
        boss_r=0.084,
        cap_r=0.078,
        out_reach=0.194,
        nut_r=0.025,
        nut_len=0.028,
        segs=16,
    )
    # - 2 smaller side hose nozzles facing +X and -X -> radius 0.048 m (cap 0.058 m)
    cap_r_pt, _ = _add_nozzle(
        bm_body,
        direction=(1.0, 0.0, 0.0),
        z_center=0.490,
        neck_r=0.048,
        boss_r=0.062,
        cap_r=0.058,
        out_reach=0.174,
        nut_r=0.020,
        nut_len=0.024,
        segs=14,
    )
    cap_l_pt, _ = _add_nozzle(
        bm_body,
        direction=(-1.0, 0.0, 0.0),
        z_center=0.490,
        neck_r=0.048,
        boss_r=0.062,
        cap_r=0.058,
        out_reach=0.174,
        nut_r=0.020,
        nut_len=0.024,
        segs=14,
    )

    # 2 interlocking steel chains from side hose caps to barrel collar lugs.
    _add_side_chain(bm_body, +1.0, cap_r_pt)
    _add_side_chain(bm_body, -1.0, cap_l_pt)

    bm_bonnet = bmesh.new()
    _add_bonnet(bm_bonnet)

    body = _finalize_hydrant_part("hydrant_body", bm_body, mat_crimson, mat_gunmetal)
    bonnet = _finalize_hydrant_part("hydrant_bonnet", bm_bonnet, mat_crimson, mat_gunmetal)
    return body, bonnet


def _repack_images_as_jpeg(materials: tuple[bpy.types.Material, ...]) -> None:
    """Re-pack PNG material textures as compact JPEG so export_lod1_glb (AUTO) skips PNG bloat."""
    nodes_by_img: dict[bpy.types.Image, list[bpy.types.ShaderNodeTexImage]] = {}
    for mat in materials:
        if mat.node_tree is None:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                nodes_by_img.setdefault(node.image, []).append(node)
    for old_img, nodes in nodes_by_img.items():
        w, h = old_img.size[0], old_img.size[1]
        if w <= 0 or h <= 0:
            continue
        buf = np.empty(w * h * 4, dtype=np.float32)
        old_img.pixels.foreach_get(buf)
        rgb = buf.reshape((h, w, 4))[:, :, :3].copy()
        name = old_img.name
        cs = old_img.colorspace_settings.name
        q = 86 if cs == "sRGB" else 90
        new_img = pack_jpeg_image(f"{name}_jpg", rgb, colorspace=cs, quality=q)
        for node in nodes:
            node.image = new_img
        if old_img.users == 0:
            bpy.data.images.remove(old_img)
        new_img.name = name


def build_fire_hydrant(out_dir: str) -> None:
    """Build and export ``fire_hydrant.glb`` into ``out_dir``."""
    clear_scene()
    mat_crimson, mat_gunmetal = build_hydrant_materials()
    _repack_images_as_jpeg((mat_crimson, mat_gunmetal))
    body, bonnet = _build_hydrant_meshes(mat_crimson, mat_gunmetal)
    parts = [body, bonnet]

    # Confirm exact height normalized to TARGET_HEIGHT_M and flush at Z=0.
    reground_z0(parts)
    bmin, bmax = world_bounds(parts)
    cur_h = bmax[2] - bmin[2]
    if abs(cur_h - TARGET_HEIGHT_M) > 0.01 and cur_h > 1e-4:
        s = TARGET_HEIGHT_M / cur_h
        for part in parts:
            part.data.transform(mathutils.Matrix.Scale(s, 4))
            part.data.update()
        reground_z0(parts)
        bmin, bmax = world_bounds(parts)

    for part in parts:
        bake_ao_cavity_height_vcol(part, samples=16, attr_name="Col", distance=0.45)
        soften_vcol(part, ao_floor=0.72, ao_blend=0.40, curv_blend=0.30, height_floor=0.42)

    tris = sum(tri_count(p) for p in parts)
    assert MIN_TRIS <= tris <= 2500, f"fire_hydrant tris={tris} outside [{MIN_TRIS}, 2500]"

    drop_unused_images()

    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "fire_hydrant.glb")
    export_glb(out_path, textures_max=True, export_vertex_color="ACTIVE")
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

    body_min, body_max = world_bounds([body])
    bon_min, bon_max = world_bounds([bonnet])
    size = os.path.getsize(out_path)
    print(
        f"EXPORTED fire_hydrant.glb | {size:,} bytes | {tris:,} tris "
        f"(body={tri_count(body)}, bonnet={tri_count(bonnet)}) | "
        f"body=[{round(body_min[2], 4)}, {round(body_max[2], 4)}] "
        f"bonnet=[{round(bon_min[2], 4)}, {round(bon_max[2], 4)}] | "
        f"min={[round(x, 4) for x in bmin]} max={[round(x, 4) for x in bmax]}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build crisp mechanical fire_hydrant.glb")
    parser.add_argument("--out-dir", default=os.path.join(_SCRIPTS_DIR, "..", "..", "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_fire_hydrant(os.path.abspath(args.out_dir))
