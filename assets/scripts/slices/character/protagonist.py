"""Modular Blender 5.3 builder for playable Vice Coast protagonist (protagonist.glb).

Normalizes realistic MIT-licensed VALID avatar ``Hispanic_F_3_Busi.glb`` (1.70 m, ``minY = 0.0``,
facing ``-Z`` in glTF / ``+Y`` in Blender) featuring a **native sculpted open-front jacket**
(separated cleanly into tintable neutral ``char_jacket``, satin-cotton roughness ``0.58``),
soft off-white inner shirt (``0.86``), full-length deep indigo twill trousers (``0.95``), matte
white sneakers (``0.72``), sunlit skin (``0.44``), wavy chestnut bob hair (``0.48–0.58``),
opaque gold-framed teardrop aviator sunglasses (clean in Clay AOV), brushed-gold smartwatch
with tasteful cyan night dial, and 7 right-hand-rule locomotion clips.
"""

from __future__ import annotations

import os
import bpy
import numpy as np
from mathutils import Vector

from lib.blender_utils import SOURCES_DIR, clear_scene, drop_unused_images, tri_count
from lib.character_utils import (
    evaluated_mesh_bounds,
    find_armature,
    find_meshes_for_armature,
    normalize_rigged_character,
    repair_dielectric_pbr_orm,
)
from lib.pbr_materials import ensure_node_tree
from lib.texture_utils import pack_rgb_png
from slices.character.protagonist_anims import bake_protagonist_clips
from slices.character.protagonist_parts import (
    build_aviator_sunglasses,
    build_smartwatch,
    detect_busi_button_mask,
    detect_busi_shirt_mask,
    detect_busi_skin_mask,
    detect_busi_slate_mask,
    refine_hair_waves,
    separate_native_jacket,
)


def _dilate_mask(mask: np.ndarray, iters: int = 3) -> np.ndarray:
    out = mask
    for _ in range(iters):
        out = (
            out
            | np.roll(out, 1, axis=0)
            | np.roll(out, -1, axis=0)
            | np.roll(out, 1, axis=1)
            | np.roll(out, -1, axis=1)
        )
    return out


def _pack_clamped_normal(name: str, img: bpy.types.Image | None, max_dim: int) -> bpy.types.Image | None:
    if img is None:
        return None
    n_rgba = _img_to_rgba(img, max_dim=max_dim)
    n_rgb = np.clip(n_rgba[:, :, :3], 0.0, 1.0)
    n_rgb[:, :, 2] = np.maximum(n_rgb[:, :, 2], 0.55)
    return pack_rgb_png(name, n_rgb, colorspace="Non-Color", flip_y=True, verify=True)


def _img_to_rgba(img: bpy.types.Image, max_dim: int = 1024) -> np.ndarray:
    if img.size[0] > max_dim or img.size[1] > max_dim:
        img.scale(max_dim, max_dim)
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((h, w, 4)).copy()


def _smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(1e-6, e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _rasterize_uv_field(objs: list[bpy.types.Object], w: int, h: int, vert_fn, default_val: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """Rasterize a per-vertex scalar field into (h, w) UV space (bottom-up Blender convention)."""
    field = np.full((h, w), default_val, dtype=np.float32)
    hit = np.zeros((h, w), dtype=bool)
    wm1, hm1 = float(w - 1), float(h - 1)
    for obj in objs:
        me, uv_layer = obj.data, obj.data.uv_layers.active
        if uv_layer is None:
            continue
        uv_data = uv_layer.data
        vals = [float(vert_fn(v.co)) for v in me.vertices]
        for poly in me.polygons:
            lis = poly.loop_indices
            for k in range(1, len(lis) - 1):
                l0, l1, l2 = lis[0], lis[k], lis[k + 1]
                s0, s1, s2 = vals[me.loops[l0].vertex_index], vals[me.loops[l1].vertex_index], vals[me.loops[l2].vertex_index]
                x0, y0 = uv_data[l0].uv.x * wm1, uv_data[l0].uv.y * hm1
                x1, y1 = uv_data[l1].uv.x * wm1, uv_data[l1].uv.y * hm1
                x2, y2 = uv_data[l2].uv.x * wm1, uv_data[l2].uv.y * hm1
                denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
                if abs(denom) < 1e-6:
                    continue
                bx0, bx1 = max(0, int(min(x0, x1, x2)) - 1), min(w - 1, int(max(x0, x1, x2)) + 1)
                by0, by1 = max(0, int(min(y0, y1, y2)) - 1), min(h - 1, int(max(y0, y1, y2)) + 1)
                if bx1 < bx0 or by1 < by0:
                    continue
                py, px = np.mgrid[by0 : by1 + 1, bx0 : bx1 + 1]
                b0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / denom
                b1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / denom
                b2 = 1.0 - b0 - b1
                m = (b0 >= -0.025) & (b1 >= -0.025) & (b2 >= -0.025)
                if np.any(m):
                    field[by0 : by1 + 1, bx0 : bx1 + 1][m] = b0[m] * s0 + b1[m] * s1 + b2[m] * s2
                    hit[by0 : by1 + 1, bx0 : bx1 + 1][m] = True
    return field, hit


def _bleed_uv_field(field: np.ndarray, hit: np.ndarray, iters: int = 4) -> np.ndarray:
    out, mask = field.copy(), hit.copy()
    for _ in range(iters):
        acc, cnt = np.zeros_like(out), np.zeros_like(out)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sm = np.roll(mask, shift=(dy, dx), axis=(0, 1))
            acc += np.where(sm, np.roll(out, shift=(dy, dx), axis=(0, 1)), 0.0)
            cnt += sm.astype(np.float32)
        fill = (~mask) & (cnt > 0.0)
        if not np.any(fill):
            break
        out[fill], mask[fill] = acc[fill] / cnt[fill], True
    return out


def _jacket_shade_at(co: Vector, split_z: float = 0.782) -> float:
    x, y, z = co.x, co.y, co.z
    v_apex_z, v_slope = 1.215, 0.068 / 0.200
    z_hem = z - split_z
    shade = 0.72 + 0.28 * _smoothstep(0.0, 0.105, z_hem) - 0.08 * float(np.exp(-((z_hem - 0.016) / 0.0065) ** 2))
    front_w = _smoothstep(0.012, 0.060, y)
    if front_w > 0.0 and 1.13 <= z <= 1.50:
        d_lapel = max(0.0, abs(x) - (z - v_apex_z) * v_slope) if z >= v_apex_z else float(np.hypot(x, (z - v_apex_z) * 1.15))
        lapel = -0.22 * float(np.exp(-(d_lapel / 0.013) ** 2)) + 0.075 * float(np.exp(-((d_lapel - 0.030) / 0.015) ** 2)) - 0.13 * float(np.exp(-((d_lapel - 0.056) / 0.016) ** 2))
        apex_ao = float(np.exp(-(x / 0.028) ** 2 - ((z - 1.19) / 0.034) ** 2))
        shade += (lapel * (1.0 - _smoothstep(1.465, 1.50, z)) - 0.10 * apex_ao) * front_w
    shade *= 1.0 - 0.16 * _smoothstep(1.40, 1.495, z)
    underarm = float(np.exp(-((abs(x) - 0.135) / 0.048) ** 2 - ((z - 1.25) / 0.095) ** 2 - (y / 0.065) ** 2))
    dart = float(np.exp(-((abs(x) - 0.065) / 0.020) ** 2 - ((z - 1.00) / 0.11) ** 2))
    return max(0.56, min(1.08, shade - 0.10 * underarm - 0.045 * dart * front_w))


def _shirt_shade_at(co: Vector) -> float:
    x, y, z = co.x, co.y, co.z
    if y <= 0.018 or z < 1.19 or z > 1.44:
        return 1.0
    d_in = max(0.0, max(0.0, (z - 1.215) * (0.068 / 0.200)) - abs(x))
    ao = (0.66 + 0.34 * _smoothstep(0.0, 0.034, d_in)) * (1.0 - 0.20 * _smoothstep(1.345, 1.425, z))
    return max(0.58, min(1.0, ao - 0.05 * float(np.exp(-(x / 0.016) ** 2)) * _smoothstep(1.22, 1.32, z)))


def _iter_action_fcurves(action: bpy.types.Action) -> list:
    fcs = list(getattr(action, "fcurves", ()))
    if fcs:
        return fcs
    return [fc for layer in getattr(action, "layers", ()) for strip in getattr(layer, "strips", ()) for bag in getattr(strip, "channelbags", ()) for fc in bag.fcurves]


def _ground_idle_action(arm_obj: bpy.types.Object, meshes: list[bpy.types.Object]) -> None:
    act, hips_b = bpy.data.actions.get("Idle"), arm_obj.data.bones.get("Hips")
    if act is None or hips_b is None:
        return
    loc_fcs = {fc.array_index: fc for fc in _iter_action_fcurves(act) if fc.data_path == 'pose.bones["Hips"].location'}
    if len(loc_fcs) < 3:
        return
    inv_rot = hips_b.matrix_local.to_3x3().inverted()
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    arm_obj.animation_data.action = act
    frames = sorted({int(round(kp.co.x)) for fc in loc_fcs.values() for kp in fc.keyframe_points})
    deltas: dict[int, Vector] = {}
    for f in frames:
        bpy.context.scene.frame_set(f)
        deltas[f] = inv_rot @ Vector((0.0, 0.0, -evaluated_mesh_bounds(meshes)[0].z))
    for axis, fc in loc_fcs.items():
        for kp in fc.keyframe_points:
            d = deltas.get(int(round(kp.co.x)))
            if d is not None:
                kp.co.y += d[axis]; kp.handle_left.y += d[axis]; kp.handle_right.y += d[axis]
        fc.update()
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    mins = []
    for f in (f0, 13, (f0 + f1) // 2, f1):
        bpy.context.scene.frame_set(max(f0, min(f1, f)))
        mins.append(round(evaluated_mesh_bounds(meshes)[0].z, 5))
    print(f"  Idle grounded sample minZ={mins}")
    arm_obj.animation_data.action = None
    bpy.context.scene.frame_set(1)
    for pb in arm_obj.pose.bones:
        pb.location, pb.rotation_quaternion, pb.scale = (0.0, 0.0, 0.0), (1.0, 0.0, 0.0, 0.0), (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()


def _build_body_and_jacket_textures(
    srgb: np.ndarray,
    norm_img: bpy.types.Image | None,
    eye_mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, bpy.types.Image | None]:
    """Build body/jacket diffuse & ORM arrays plus clamped normal map."""
    h, w, _ = srgb.shape
    luma = 0.2126 * srgb[:, :, 0] + 0.7152 * srgb[:, :, 1] + 0.0722 * srgb[:, :, 2]

    is_slate = detect_busi_slate_mask(srgb)
    is_shirt = detect_busi_shirt_mask(srgb)
    is_shirt_dil = _dilate_mask(is_shirt, iters=3)
    yy, xx = np.mgrid[0:h, 0:w]
    uu = xx / max(1.0, w - 1.0)
    vv = yy / max(1.0, h - 1.0)  # Blender pixels bottom-up: vv=1 is top of PNG

    is_shoe = (luma < 0.22) & (~is_slate) & (uu > 0.76) & (vv > 0.58) & (vv < 0.90)
    is_eye_white = (
        (np.abs(srgb[:, :, 0] - srgb[:, :, 1]) < 0.06)
        & (np.abs(srgb[:, :, 1] - srgb[:, :, 2]) < 0.06)
        & (luma > 0.62)
        & (~is_shirt_dil)
    )
    is_skin = detect_busi_skin_mask(srgb, exclude_mask=(is_slate | is_shirt_dil | is_shoe))
    is_button = detect_busi_button_mask(srgb) & (~is_skin)

    # Widened PBR roughness separation across Roughness/Metal AOV:
    # eye 0.06 | hair 0.36 | skin 0.48 | sneakers 0.58 | matte jacket 0.72 | tee 0.86 | denim 0.94
    is_dark_garment_shadow = (~is_skin) & (~is_shirt_dil) & (~is_shoe) & (~is_eye_white) & (luma < 0.30)
    is_jeans = is_slate | is_dark_garment_shadow
    body_rough = np.where(is_jeans, 0.94, np.where(is_shirt_dil, 0.86, np.where(is_shoe, 0.58, np.where(is_eye_white | eye_mask, 0.06, np.where(is_skin, 0.48, 0.64))))).astype(np.float32)
    ao_raw = np.clip(0.76 + 0.24 * np.clip((luma - 0.10) / 0.68, 0.0, 1.0), 0.72, 1.0).astype(np.float32)
    ao = np.where(is_skin, np.maximum(ao_raw, 0.88), np.where(is_jeans, np.maximum(ao_raw, 0.86), ao_raw))
    body_orm_rgb = np.stack((ao, body_rough, np.zeros_like(body_rough)), axis=-1)

    # Matte woven cotton/twill bomber jacket ORM centered strictly at 0.72.
    twill = 0.012 * np.sin((xx + yy) * 0.24) + 0.008 * np.cos((xx - yy) * 0.20)
    med_j = float(np.median(luma[is_slate])) if np.any(is_slate) else 0.18
    j_rough = np.clip(0.72 + twill * 1.4 - (luma - med_j) * 0.12, 0.66, 0.78).astype(np.float32)
    j_ao = np.clip(0.84 + 0.16 * np.clip((luma - 0.08) / 0.24, 0.0, 1.0), 0.80, 1.0).astype(np.float32)

    # Neutral tintable jacket albedo (cleans dark front-slit, shadows & painted button dots into uniform cloth).
    j_val = np.clip(0.82 + (luma - med_j) * 0.90 + twill * 0.85, 0.73, 0.89)
    j_val = np.where(is_button | (luma < 0.14) | is_shirt, 0.80, j_val)
    jacket_rgb = np.stack((j_val, j_val, j_val), axis=-1)

    # Body diffuse: soft off-white inner shirt + uniform deep indigo jeans (zero pelvis blotch!) + white sneakers.
    body_rgb = srgb.copy()
    med_s = float(np.median(luma[is_shirt])) if np.any(is_shirt) else 0.53
    tee_val = np.clip(0.82 + (luma - med_s) * 0.75 + twill * 0.5, 0.77, 0.87)
    tee_rgb = np.stack((tee_val, tee_val * 0.992, tee_val * 0.972), axis=-1)
    body_rgb = np.where(is_shirt_dil[:, :, None], tee_rgb, body_rgb)

    denim_grain = (0.009 * np.sin(xx * 0.22 + yy * 0.12)).astype(np.float32)
    denim_base = np.array([0.17, 0.25, 0.38], dtype=np.float32) + np.clip((luma[:, :, None] - med_j) * 0.45, -0.05, 0.08) + denim_grain[:, :, None]
    denim_col = np.clip(denim_base, 44.0 / 255.0, 152.0 / 255.0)
    body_rgb = np.where(is_jeans[:, :, None], denim_col, body_rgb)

    shoe_col = np.clip(np.array([0.80, 0.79, 0.76], dtype=np.float32) + (luma[:, :, None] - 0.08) * 0.30, 0.68, 0.86)
    body_rgb = np.where(is_shoe[:, :, None], shoe_col, body_rgb)

    norm_packed = _pack_clamped_normal("char_normal", norm_img, max_dim=1024)
    return body_rgb, jacket_rgb, body_orm_rgb, np.stack((j_ao, j_rough), axis=-1), is_shirt_dil, norm_packed


def _build_hair_textures(
    hair_img: bpy.types.Image,
    hair_norm: bpy.types.Image | None,
) -> tuple[bpy.types.Image, bpy.types.Image, bpy.types.Image | None]:
    h_rgba = _img_to_rgba(hair_img, max_dim=512)
    h_srgb = np.clip(h_rgba[:, :, :3], 40.0 / 255.0, 220.0 / 255.0)
    luma0 = 0.2126 * h_srgb[:, :, 0] + 0.7152 * h_srgb[:, :, 1] + 0.0722 * h_srgb[:, :, 2]
    h_hi = np.clip((luma0 - 0.14) / 0.30, 0.0, 1.0)[:, :, None]
    base_ch = np.array([0.36, 0.24, 0.18], dtype=np.float32)
    hi_ch = np.array([0.55, 0.37, 0.27], dtype=np.float32)
    h_srgb = np.clip(h_srgb * 0.45 + (base_ch * (1.0 - h_hi) + hi_ch * h_hi) * 0.65, 42.0 / 255.0, 210.0 / 255.0)
    luma = 0.2126 * h_srgb[:, :, 0] + 0.7152 * h_srgb[:, :, 1] + 0.0722 * h_srgb[:, :, 2]
    med_h = float(np.median(luma))
    ao = np.clip(0.74 + 0.26 * np.clip(luma / max(0.20, med_h * 1.15), 0.0, 1.0), 0.74, 1.0).astype(np.float32)
    rough = np.clip(0.36 - (luma - med_h) * 0.22, 0.30, 0.42).astype(np.float32)
    orm_rgb = np.stack((ao, rough, np.zeros_like(rough)), axis=-1)

    diff_p = pack_rgb_png("char_hair_diffuse", h_srgb, colorspace="sRGB", flip_y=True, verify=True)
    orm_p = pack_rgb_png("char_hair_orm", orm_rgb, colorspace="Non-Color", flip_y=True, verify=True)
    norm_p = _pack_clamped_normal("char_hair_normal", hair_norm, max_dim=512)
    return diff_p, orm_p, norm_p


def _make_textured_char_mat(
    name: str,
    diff_img: bpy.types.Image,
    orm_img: bpy.types.Image,
    norm_img: bpy.types.Image | None,
    normal_strength: float = 0.72,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    d_node = nt.nodes.new("ShaderNodeTexImage")
    d_node.image = diff_img
    nt.links.new(tc.outputs["UV"], d_node.inputs["Vector"])
    nt.links.new(d_node.outputs["Color"], bsdf.inputs["Base Color"])
    repair_dielectric_pbr_orm(mat, orm_img, normal_image=norm_img, normal_strength=normal_strength)
    return mat


def build_protagonist(out_dir: str) -> None:
    print("\n--- Building protagonist.glb (Vice Coast Hero — Native Jacket Hispanic_F_3_Busi) ---")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(SOURCES_DIR, "Hispanic_F_3_Busi.glb"))

    arm_obj = find_armature(bpy.data.objects)
    if arm_obj is None:
        raise RuntimeError("Hispanic_F_3_Busi.glb imported without an armature")

    for name in ("h_TeethUp", "h_TeethDown"):
        o = bpy.data.objects.get(name)
        if o is not None:
            bpy.data.objects.remove(o, do_unlink=True)

    meshes = find_meshes_for_armature(arm_obj)
    normalize_rigged_character(arm_obj, meshes, target_height=1.70, rot_z_rad=None)

    body_obj = bpy.data.objects["H_DDS_HighRes"]
    hair_obj = bpy.data.objects["h_wig"]
    eye_l = bpy.data.objects["h_L_eye"]
    eye_r = bpy.data.objects["h_R_eye"]
    gland_l = bpy.data.objects.get("h_L_gland")
    gland_r = bpy.data.objects.get("h_R_gland")

    left_eye_c = sum((eye_l.matrix_world @ v.co for v in eye_l.data.vertices), Vector()) / max(1, len(eye_l.data.vertices))
    right_eye_c = sum((eye_r.matrix_world @ v.co for v in eye_r.data.vertices), Vector()) / max(1, len(eye_r.data.vertices))

    eye_objs = [eo for eo in (eye_l, eye_r, gland_l, gland_r) if eo is not None]
    _, eye_mask = _rasterize_uv_field(eye_objs, 1024, 1024, lambda _co: 1.0, default_val=0.0)

    bpy.ops.object.select_all(action="DESELECT")
    body_obj.select_set(True)
    for eo in eye_objs:
        eo.select_set(True)
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.join()
    body_obj.name = "char_body"
    body_obj.data.name = "char_body"
    hair_obj.name = "char_hair"
    hair_obj.data.name = "char_hair"
    refine_hair_waves(hair_obj)

    body_diff_src = bpy.data.images["Body_color_file"]
    body_norm_src = bpy.data.images.get("Hispanic_F_3_Busi_high_nm")
    hair_diff_src = bpy.data.images["Hair_color_file"]
    hair_norm_src = bpy.data.images.get("Hispanic_F_3_Busi_wig_nm")

    body_rgba_srgb = np.clip(_img_to_rgba(body_diff_src, max_dim=1024)[:, :, :3], 38.0 / 255.0, 228.0 / 255.0)
    body_rgb, jacket_rgb, body_orm_rgb, j_ao_r, is_shirt_dil, norm_img = _build_body_and_jacket_textures(
        body_rgba_srgb, body_norm_src, eye_mask
    )
    hair_diff, hair_orm, hair_norm = _build_hair_textures(hair_diff_src, hair_norm_src)

    for mo in (body_obj, hair_obj):
        if mo.data.shape_keys is not None:
            mo.shape_key_clear()

    # Decimate lightly BEFORE native jacket split (keeps ~36k tris <= 40k budget) for razor-clean lapels!
    if tri_count(body_obj) > 33000:
        pf_vg = body_obj.vertex_groups.new(name="protect_face")
        pf_vg.add([v.index for v in body_obj.data.vertices if v.co.z > 1.45], 1.0, "REPLACE")
        mod = body_obj.modifiers.new(name="DecimateBody", type="DECIMATE")
        mod.ratio = 32500.0 / tri_count(body_obj)
        mod.vertex_group = "protect_face"
        mod.invert_vertex_group = True
        bpy.ops.object.select_all(action="DESELECT")
        body_obj.select_set(True)
        bpy.context.view_layer.objects.active = body_obj
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)
        pf_del = body_obj.vertex_groups.get("protect_face")
        if pf_del is not None:
            body_obj.vertex_groups.remove(pf_del)

    tmp_mat = bpy.data.materials.new(name="mat_char_jacket_tmp")
    jacket_obj = separate_native_jacket(body_obj, body_rgba_srgb, tmp_mat, split_z=0.782)
    bpy.data.materials.remove(tmp_mat)

    # Paint soft 3D-aligned collar-lapel & hem AO/crevice shading onto jacket + shirt V-neck border.
    j_shade_raw, j_hit = _rasterize_uv_field([jacket_obj], 1024, 1024, _jacket_shade_at, default_val=1.0)
    j_shade = _bleed_uv_field(j_shade_raw, j_hit, iters=4)
    jacket_rgb = np.clip(jacket_rgb * j_shade[:, :, None], 0.44, 0.90)
    j_ao = np.clip(j_ao_r[:, :, 0] * (0.76 + 0.24 * np.clip(j_shade, 0.0, 1.0)), 0.70, 1.0).astype(np.float32)
    j_rough = np.clip(j_ao_r[:, :, 1] + np.maximum(0.0, 0.90 - j_shade) * 0.10, 0.66, 0.80).astype(np.float32)
    jacket_orm_rgb = np.stack((j_ao, j_rough, np.zeros_like(j_rough)), axis=-1)

    t_shade_raw, t_hit = _rasterize_uv_field([body_obj], 1024, 1024, _shirt_shade_at, default_val=1.0)
    t_shade = _bleed_uv_field(t_shade_raw, t_hit, iters=4)
    t_tint = np.stack((
        np.ones_like(t_shade),
        0.96 + 0.04 * t_shade,
        0.93 + 0.07 * t_shade,
    ), axis=-1)
    body_rgb = np.where(
        is_shirt_dil[:, :, None],
        np.clip(body_rgb * t_shade[:, :, None] * t_tint, 0.44, 0.90),
        body_rgb,
    )

    body_diff = pack_rgb_png("char_body_diffuse", body_rgb, colorspace="sRGB", flip_y=True, verify=True)
    jacket_diff = pack_rgb_png("char_jacket_diffuse", jacket_rgb, colorspace="sRGB", flip_y=True, verify=True)
    body_orm = pack_rgb_png("char_body_orm", body_orm_rgb, colorspace="Non-Color", flip_y=True, verify=True)
    jacket_orm = pack_rgb_png("char_jacket_orm", jacket_orm_rgb, colorspace="Non-Color", flip_y=True, verify=True)

    body_mat = _make_textured_char_mat("mat_char_body", body_diff, body_orm, norm_img, normal_strength=0.44)
    jacket_mat = _make_textured_char_mat("mat_char_jacket", jacket_diff, jacket_orm, norm_img, normal_strength=0.78)
    hair_mat = _make_textured_char_mat("mat_char_hair", hair_diff, hair_orm, hair_norm, normal_strength=1.02)

    body_obj.data.materials.clear()
    body_obj.data.materials.append(body_mat)
    jacket_obj.data.materials.clear()
    jacket_obj.data.materials.append(jacket_mat)
    hair_obj.data.materials.clear()
    hair_obj.data.materials.append(hair_mat)

    lens_obj, frame_obj = build_aviator_sunglasses(arm_obj, left_eye_c, right_eye_c)
    watch_case, watch_dial = build_smartwatch(arm_obj)
    metal_mat = bpy.data.materials.get("mat_char_metal")
    if metal_mat is not None and metal_mat.node_tree is not None:
        m_bsdf = next((n for n in metal_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if m_bsdf is not None:
            m_bsdf.inputs["Metallic"].default_value = 0.88
            m_bsdf.inputs["Roughness"].default_value = 0.22
    bpy.ops.object.select_all(action="DESELECT")
    frame_obj.select_set(True)
    watch_case.select_set(True)
    bpy.context.view_layer.objects.active = frame_obj
    bpy.ops.object.join()
    frame_obj.name = "char_metal_acc"
    frame_obj.data.name = "char_metal_acc"

    bake_protagonist_clips(arm_obj)
    final_meshes = [body_obj, jacket_obj, hair_obj, lens_obj, frame_obj, watch_dial]
    _ground_idle_action(arm_obj, final_meshes)
    drop_unused_images()
    mn, mx = evaluated_mesh_bounds(final_meshes)
    total_tris = sum(tri_count(m) for m in final_meshes)
    print(f"  protagonist bounds: min=({mn.x:.3f},{mn.y:.3f},{mn.z:.3f}) max=({mx.x:.3f},{mx.y:.3f},{mx.z:.3f}) tris={total_tris:,}")

    out_path = os.path.join(out_dir, "protagonist.glb")
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in final_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_skins=True,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_animation_mode="NLA_TRACKS",
        export_image_format="AUTO",
        export_materials="EXPORT",
    )
    print(f"  Exported {out_path} ({os.path.getsize(out_path):,} bytes)")
