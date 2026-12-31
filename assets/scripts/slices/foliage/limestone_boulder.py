"""Blender 5.3 builder for Vice Coast weathered coquina limestone boulder (limestone_boulder.glb)."""
from __future__ import annotations

import argparse, math, os, sys
import bmesh, bpy, mathutils, numpy as np

SCRIPT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if SCRIPT_ROOT not in sys.path:
    sys.path.insert(0, SCRIPT_ROOT)

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, SOURCES_DIR, apply_transform_and_unparent, bake_ao_cavity_height_vcol,
    clear_scene, decimate_object, drop_unused_images, export_glb, export_lod1_glb, mesh_objs,
    reground_z0, tri_count, world_bounds,
)
from lib.pbr_materials import ensure_node_tree
from lib.texture_utils import hex_rgb_srgb, load_image_np
from slices.foliage.foliage_common import strip_glb_suffixes

BOULDER_GLTF = os.path.join(SOURCES_DIR, "boulder_01", "boulder_01_1k.gltf")
BOULDER_TEX_DIR = os.path.join(SOURCES_DIR, "boulder_01", "textures")
SEASIDE_TEX_DIR = os.path.join(SOURCES_DIR, "textures", "seaside_rock")
TARGET_TRIS_LOD0, TEX_SIZE = 2050, 1024
TARGET_DIMS = (1.92, 1.58, 0.92)  # Blender (X=widthX, Y=lengthZ, Z=heightY)


def _import_source_boulder() -> bpy.types.Object:
    """Import high-poly CC0 boulder_01_1k.gltf joined into one untouched reference mesh."""
    if not os.path.exists(BOULDER_GLTF):
        raise FileNotFoundError(f"Missing CC0 boulder source: {BOULDER_GLTF}")
    bpy.ops.import_scene.gltf(filepath=BOULDER_GLTF)
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    objs = mesh_objs()
    if not objs:
        raise RuntimeError(f"No mesh objects imported from {BOULDER_GLTF}")
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    src = bpy.context.view_layer.objects.active
    apply_transform_and_unparent([src]); src.name = "_src_boulder_high"
    return src


def _build_lowpoly_rock(src: bpy.types.Object) -> bpy.types.Object:
    """Rebuild watertight manifold from exact unique positions and decimate (no remove_doubles)."""
    pos_idx, verts, remap = {}, [], []
    for v in src.data.vertices:
        key = (round(v.co.x, 6), round(v.co.y, 6), round(v.co.z, 6))
        if (idx := pos_idx.get(key)) is None:
            idx = len(verts); pos_idx[key] = idx; verts.append(v.co.copy())
        remap.append(idx)
    faces = [f for p in src.data.polygons if len(set(f := [remap[vi] for vi in p.vertices])) == len(f)]
    me = bpy.data.meshes.new("limestone_rock"); me.from_pydata(verts, [], faces); me.update()
    low = bpy.data.objects.new("limestone_rock", me); bpy.context.scene.collection.objects.link(low)
    decimate_object(low, target_tris=TARGET_TRIS_LOD0, preserve_sharp=False)
    for p in low.data.polygons: p.use_smooth = True
    low.data.update(); return low


def _bisect_base_plane(obj: bpy.types.Object, z_cut: float, cap_base: bool) -> None:
    """Slice underside at z_cut (clear below) and optionally build a flat sharp-rimmed base cap."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    res = bmesh.ops.bisect_plane(bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
                                 plane_co=(0.0, 0.0, z_cut), plane_no=(0.0, 0.0, 1.0), clear_inner=True)
    for v in bm.verts:
        if v.co.z < z_cut: v.co.z = z_cut
    if cap_base:
        cut_e = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        for e in cut_e: e.smooth = False
        fill = bmesh.ops.edgeloop_fill(bm, edges=cut_e)["faces"] if cut_e else []
        for f in fill: f.smooth = False
        if fill: bmesh.ops.triangulate(bm, faces=fill)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data); bm.free(); obj.data.update()


def _sculpt_coquina_strata(obj: bpy.types.Object) -> None:
    """Terrace spiky peaks and add subtle horizontal sedimentary coquina bedding ledges."""
    bm = bmesh.new(); bm.from_mesh(obj.data)
    for v in bm.verts:
        if v.co.z > 0.68:
            v.co.z = 0.68 + (v.co.z - 0.68) * 0.62
        if v.co.z > 0.09:
            s = 1.0 + 0.018 * math.sin(v.co.z * 20.0 + v.co.x * 1.4)
            v.co.x *= s
            v.co.y *= s
    bm.to_mesh(obj.data); bm.free(); obj.data.update()


def _normalize_and_seat_pair(src: bpy.types.Object, low: bpy.types.Object) -> None:
    """Orient, bisect bottom 34% for a rock-solid flat base, rescale to TARGET_DIMS, and ground."""
    bmin, bmax = world_bounds([src])
    rot_m = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Z") if (bmax[1] - bmin[1]) > (bmax[0] - bmin[0]) else mathutils.Matrix.Identity(4)
    for o in (src, low): o.data.transform(rot_m); o.data.update()
    bmin, bmax = world_bounds([src])
    z_cut = bmin[2] + (bmax[2] - bmin[2]) * 0.34
    _bisect_base_plane(low, z_cut, True); _bisect_base_plane(src, z_cut, False)
    bmin, bmax = world_bounds([low])
    cx, cy, mz = (bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5, bmin[2]
    xf = mathutils.Matrix.Diagonal((TARGET_DIMS[0] / max(1e-5, bmax[0] - bmin[0]),
                                    TARGET_DIMS[1] / max(1e-5, bmax[1] - bmin[1]),
                                    TARGET_DIMS[2] / max(1e-5, bmax[2] - bmin[2]), 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -mz))
    for o in (src, low): o.data.transform(xf); o.data.update()
    # Soften the bisected bottom skirt into a natural weathered rock shoulder while keeping z=0 flat.
    bm = bmesh.new(); bm.from_mesh(low.data)
    for v in bm.verts:
        if v.co.z <= 0.085:
            ang = math.atan2(v.co.y, v.co.x)
            t = 1.0 - max(0.0, v.co.z) / 0.085
            inward = (0.032 + 0.026 * (0.5 + 0.5 * (math.sin(3.0 * ang) + math.cos(5.0 * ang)) * 0.5)) * t
            v.co.x *= 1.0 - inward
            v.co.y *= 1.0 - inward
    bm.to_mesh(low.data); bm.free(); low.data.update()
    _sculpt_coquina_strata(src)
    _sculpt_coquina_strata(low)
    reground_z0([src, low])
    bpy.ops.object.select_all(action="DESELECT"); low.select_set(True); bpy.context.view_layer.objects.active = low
    wn = low.modifiers.new("BoulderWeightedNorm", "WEIGHTED_NORMAL")
    wn.mode, wn.weight, wn.thresh, wn.keep_sharp = "FACE_AREA", 65, 0.01, True
    bpy.ops.object.modifier_apply(modifier=wn.name); low.data.update()


def _unwrap_smart_project(low: bpy.types.Object) -> None:
    """Smart-project non-overlapping UV islands so steep rock walls keep uniform texel density."""
    if not low.data.uv_layers:
        low.data.uv_layers.new(name="UVMap")
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60.0), island_margin=0.015, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    low.data.update()


def _calibrate_source_maps() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Blend CC0 boulder_01 maps with warm Vice Coast coquina limestone and seaside_rock grain."""
    b_diff = load_image_np(os.path.join(BOULDER_TEX_DIR, "boulder_01_diff_1k.jpg"), "sRGB", TEX_SIZE, 3)
    b_arm = load_image_np(os.path.join(BOULDER_TEX_DIR, "boulder_01_arm_1k.jpg"), "Non-Color", TEX_SIZE, 3)
    b_nor = load_image_np(os.path.join(BOULDER_TEX_DIR, "boulder_01_nor_gl_1k.jpg"), "Non-Color", TEX_SIZE, 3)
    s_diff = load_image_np(os.path.join(SEASIDE_TEX_DIR, "seaside_rock_diffuse_1k.jpg"), "sRGB", TEX_SIZE, 3)
    luma = 0.2126 * b_diff[:, :, 0] + 0.7152 * b_diff[:, :, 1] + 0.0722 * b_diff[:, :, 2]
    p_lo, p_hi = float(np.percentile(luma, 8)), float(np.percentile(luma, 94))
    ao_raw = np.clip(b_arm[:, :, 0], 0.35, 1.0)
    sun = np.clip(np.clip((luma - p_lo) / max(1e-4, p_hi - p_lo), 0.0, 1.0) * 0.62 + ao_raw * 0.38, 0.0, 1.0)
    c0, c1 = hex_rgb_srgb("#9a835e")[None, None, :], hex_rgb_srgb("#e6d1a8")[None, None, :]
    b_tint = np.clip(b_diff / np.maximum(luma[:, :, None], 1e-4), 0.72, 1.28)
    b_tint[:, :, 2] *= 0.94
    s_luma = 0.2126 * s_diff[:, :, 0] + 0.7152 * s_diff[:, :, 1] + 0.0722 * s_diff[:, :, 2]
    grain = np.clip(s_luma / max(1e-4, float(np.mean(s_luma))) - 1.0, -0.35, 0.35)
    base_diff = (c0 + (c1 - c0) * sun[:, :, None]) * (0.88 + 0.12 * b_tint) * (1.0 + 0.22 * grain[:, :, None]) * np.array([1.04, 1.00, 0.90], dtype=np.float32)
    moss_t = np.clip((0.64 - ao_raw) / 0.24, 0.0, 1.0)
    cluster = np.clip(1.0 + 0.72 * grain, 0.62, 1.28)
    moss_m = np.clip((moss_t ** 0.72) * cluster, 0.0, 1.0)[:, :, None] * 0.82
    occ_t = np.clip((0.50 - ao_raw) / 0.15, 0.0, 1.0)[:, :, None]
    hi_mix = np.clip(0.42 + 1.5 * grain, 0.0, 1.0)[:, :, None]
    moss_col = hex_rgb_srgb("#526b2a")[None, None, :] * (1.0 - hi_mix) + hex_rgb_srgb("#627834")[None, None, :] * hi_mix
    crevice_col = moss_col * (1.0 - 0.45 * occ_t) + hex_rgb_srgb("#37451d")[None, None, :] * (0.45 * occ_t)
    diff_cal = clamp_dielectric_srgb(base_diff * (1.0 - moss_m) + crevice_col * moss_m)
    r_lo, r_hi = float(np.percentile(b_arm[:, :, 1], 5)), float(np.percentile(b_arm[:, :, 1], 95))
    rough = np.clip(0.74 + 0.22 * np.clip((b_arm[:, :, 1] - r_lo) / max(1e-4, r_hi - r_lo), 0.0, 1.0) + 0.04 * moss_m[:, :, 0], 0.74, 0.96)
    return diff_cal, np.stack((ao_raw, rough, np.zeros_like(ao_raw)), axis=-1).astype(np.float32), clamp_nor_gl(b_nor, min_z=0.68)


def _bake_pbr_from_highpoly(src: bpy.types.Object, low: bpy.types.Object) -> bpy.types.Material:
    """Bake calibrated coquina diffuse, ARM, and tangent-space normal from 66k src onto 1.7k low."""
    diff_cal, arm_cal, nor_cal = _calibrate_source_maps()

    def _raw_img(name: str, rgb: np.ndarray) -> bpy.types.Image:
        im = bpy.data.images.new(name, width=TEX_SIZE, height=TEX_SIZE, alpha=False, float_buffer=True)
        im.colorspace_settings.name = "Non-Color"
        rgba = np.ones((TEX_SIZE, TEX_SIZE, 4), dtype=np.float32); rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)
        im.pixels.foreach_set(rgba.ravel()); return im

    src_d, src_a, src_n = _raw_img("_src_d", diff_cal), _raw_img("_src_a", arm_cal), _raw_img("_src_n", nor_cal)
    scene = bpy.context.scene
    scene.render.engine, scene.view_settings.view_transform = "CYCLES", "Raw"
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = "CPU", 1, False
    bk = scene.render.bake
    bk.use_selected_to_active, bk.use_clear, bk.cage_extrusion, bk.max_ray_distance, bk.margin = True, True, 0.08, 0.22, 16

    def _bake(btype: str, src_img: bpy.types.Image, is_norm: bool = False) -> np.ndarray:
        sm = bpy.data.materials.new("_bake_src"); nt = ensure_node_tree(sm); nt.nodes.clear()
        out, tx = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeTexImage"); tx.image = src_img
        if is_norm:
            bsdf, nm = nt.nodes.new("ShaderNodeBsdfPrincipled"), nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 0.85
            nt.links.new(tx.outputs["Color"], nm.inputs["Color"]); nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        else:
            em = nt.nodes.new("ShaderNodeEmission")
            nt.links.new(tx.outputs["Color"], em.inputs["Color"]); nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
        src.data.materials.clear(); src.data.materials.append(sm)
        dst = bpy.data.images.new(f"_dst_{btype}", width=TEX_SIZE, height=TEX_SIZE, alpha=False, float_buffer=True)
        dst.colorspace_settings.name = "Non-Color"
        dm = bpy.data.materials.new("_bake_dst"); dnt = ensure_node_tree(dm)
        dt = dnt.nodes.new("ShaderNodeTexImage"); dt.image = dst; dnt.nodes.active = dt
        low.data.materials.clear(); low.data.materials.append(dm)
        bpy.ops.object.select_all(action="DESELECT"); src.select_set(True); low.select_set(True)
        bpy.context.view_layer.objects.active = low; bpy.ops.object.bake(type=btype, margin=16)
        buf = np.empty(TEX_SIZE * TEX_SIZE * 4, dtype=np.float32); dst.pixels.foreach_get(buf)
        bpy.data.images.remove(dst); bpy.data.materials.remove(dm); bpy.data.materials.remove(sm)
        return buf.reshape((TEX_SIZE, TEX_SIZE, 4))[:, :, :3].copy()

    bd_raw, ba_raw, bn_raw = _bake("EMIT", src_d), _bake("EMIT", src_a), _bake("NORMAL", src_n, is_norm=True)
    for im in (src_d, src_a, src_n):
        bpy.data.images.remove(im)
    hit = ba_raw[:, :, 1] > 0.65  # Isolates valid baked limestone texels (no dark fringe).
    fill_d = bd_raw[hit].mean(axis=0) if np.any(hit) else hex_rgb_srgb("#a89c86")
    fill_ao = float(ba_raw[:, :, 0][hit].mean()) if np.any(hit) else 0.78
    fill_r = float(ba_raw[:, :, 1][hit].mean()) if np.any(hit) else 0.86
    bd = clamp_dielectric_srgb(np.where(hit[:, :, None], bd_raw, fill_d[None, None, :]))
    ba = np.stack((np.clip(np.where(hit, ba_raw[:, :, 0], fill_ao), 0.35, 1.0),
                   np.clip(np.where(hit, ba_raw[:, :, 1], fill_r), 0.74, 0.96), np.zeros((TEX_SIZE, TEX_SIZE), np.float32)), axis=-1).astype(np.float32)
    bn = clamp_nor_gl(np.where(hit[:, :, None], bn_raw, np.array([0.5, 0.5, 1.0], dtype=np.float32)[None, None, :]), min_z=0.62)
    print(f"BAKED_STATS | cov={hit.mean()*100:.1f}% | diff_mean={np.round(bd.mean(axis=(0,1))*255,1)} | arm_mean={np.round(ba.mean(axis=(0,1)),3)} | nor_b_mean={bn[:,:,2].mean()*255:.1f}")
    arm_img = pack_jpeg_image("limestone_rock_arm", ba, "Non-Color", quality=90)
    arm_img.scale(512, 512)
    arm_img.pack()
    mat = make_arm_pbr_mat("limestone_rock_pbr",
        pack_jpeg_image("limestone_rock_diff", bd, "sRGB", quality=88),
        arm_img,
        pack_jpeg_image("limestone_rock_nor_gl", bn, "Non-Color", quality=92),
        normal_strength=1.45, double_sided=False, metallic_guard=0.0)
    mat.use_backface_culling = True; return mat


def build_limestone_boulder(out_dir: str) -> None:
    """Build and export limestone_boulder.glb and limestone_boulder_lod1.glb."""
    clear_scene(); os.makedirs(out_dir, exist_ok=True)
    src = _import_source_boulder(); low = _build_lowpoly_rock(src)
    _normalize_and_seat_pair(src, low); _unwrap_smart_project(low)
    mat = _bake_pbr_from_highpoly(src, low)
    bpy.data.objects.remove(src, do_unlink=True)
    low.data.materials.clear(); low.data.materials.append(mat)
    bake_ao_cavity_height_vcol(low, samples=10, attr_name="Col", distance=0.85)
    soften_vcol(low, ao_floor=0.52, ao_blend=0.58)
    drop_unused_images()
    out_path = os.path.join(out_dir, "limestone_boulder.glb")
    export_glb(out_path)
    for im_name in ("limestone_rock_diff", "limestone_rock_arm", "limestone_rock_nor_gl"):
        im = bpy.data.images.get(im_name)
        if im is not None:
            im.scale(64, 64)
            im.pack()
    strip_glb_suffixes(export_lod1_glb(out_path, ratio=0.10, min_tris=160))
    bmin, bmax = world_bounds([low])
    print(f"LIMESTONE_BOULDER | tris={tri_count(low)} | dims=({bmax[0]-bmin[0]:.3f}, {bmax[1]-bmin[1]:.3f}, {bmax[2]-bmin[2]:.3f}) | minZ={bmin[2]:.4f} | bytes={os.path.getsize(out_path):,}")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Build limestone_boulder.glb")
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    build_limestone_boulder(os.path.abspath(p.parse_args(argv).out_dir))
