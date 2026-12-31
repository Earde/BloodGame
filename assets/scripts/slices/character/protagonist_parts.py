"""Reusable L0 native garment, hair, eyewear, and smartwatch builders for protagonist.glb."""

from __future__ import annotations

import math
import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

from lib.blender_utils import hex_to_linear
from lib.pbr_materials import make_emissive_mat, make_satin_alloy_mat, make_tinted_glass_mat


def detect_busi_slate_mask(srgb: np.ndarray) -> np.ndarray:
    """Detect the slate-blue sculpted blazer & full-length trousers in Hispanic_F_3_Busi UV atlas."""
    r, g, b = srgb[:, :, 0], srgb[:, :, 1], srgb[:, :, 2]
    return (b > r + 0.03) & (g > r + 0.01) & (b < 0.48)


def detect_busi_button_mask(srgb: np.ndarray) -> np.ndarray:
    """Detect the painted violet/blue blazer button dot near the lower hem."""
    r, g, b = srgb[:, :, 0], srgb[:, :, 1], srgb[:, :, 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    not_skin = ~((r > g + 0.05) & (g > b + 0.02))
    return (b > g + 0.06) & (r < 0.50) & (b > 0.22) & (luma < 0.50) & not_skin


def detect_busi_shirt_mask(srgb: np.ndarray) -> np.ndarray:
    """Detect the light lavender-blue inner shirt chest panel in Hispanic_F_3_Busi UV atlas."""
    r, g, b = srgb[:, :, 0], srgb[:, :, 1], srgb[:, :, 2]
    return (b > r + 0.02) & (b >= 0.44) & (r > 0.34) & (g > 0.34)


def detect_busi_skin_mask(srgb: np.ndarray, exclude_mask: np.ndarray | None = None) -> np.ndarray:
    """Detect sunlit skin pixels in Hispanic_F_3_Busi UV atlas."""
    r, g, b = srgb[:, :, 0], srgb[:, :, 1], srgb[:, :, 2]
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    mask = (r > g + 0.05) & (g > b + 0.02) & (luma >= 0.28)
    return mask & (~exclude_mask) if exclude_mask is not None else mask


def _attach_rigid_to_bone(obj: bpy.types.Object, arm_obj: bpy.types.Object, bone_name: str) -> None:
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
    obj.parent = arm_obj
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    mod.use_vertex_groups = True


def _bisect_subset(bm: bmesh.types.BMesh, geom: list, plane_co: Vector, plane_no: Vector) -> None:
    if not geom:
        return
    bmesh.ops.bisect_plane(
        bm,
        geom=geom,
        dist=1e-5,
        plane_co=plane_co,
        plane_no=plane_no,
        use_snap_center=False,
        clear_outer=False,
        clear_inner=False,
    )


def separate_native_jacket(
    body_obj: bpy.types.Object,
    diff_rgba_srgb: np.ndarray,
    jacket_mat: bpy.types.Material,
    split_z: float = 0.782,
) -> bpy.types.Object:
    """Cleanly bisect & separate native sculpted jacket (laser-straight hem + clean V-neck opening)."""
    h, w, _ = diff_rgba_srgb.shape
    shirt_mask = detect_busi_shirt_mask(diff_rgba_srgb)
    skin_mask = detect_busi_skin_mask(diff_rgba_srgb, exclude_mask=shirt_mask)

    v_apex_z = 1.215
    v_top_z = 1.415
    v_top_half_w = 0.068
    v_slope = v_top_half_w / (v_top_z - v_apex_z)

    bpy.ops.object.select_all(action="DESELECT")
    body_obj.select_set(True)
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(body_obj.data)

    # 1. Bisect razor-straight horizontal jacket hem at split_z.
    hem_faces = [f for f in bm.faces if any(abs(v.co.z - split_z) < 0.035 for v in f.verts)]
    hem_edges = list({e for f in hem_faces for e in f.edges})
    hem_verts = list({v for f in hem_faces for v in f.verts})
    _bisect_subset(bm, hem_verts + hem_edges + hem_faces, Vector((0.0, 0.0, split_z)), Vector((0.0, 0.0, 1.0)))

    # 2. Bisect razor-clean diagonal V-neck lapels on front upper chest only (zero stomach hole!).
    for sx in (-1.0, 1.0):
        chest_faces = [
            f for f in bm.faces
            if (v_apex_z - 0.04) <= (sum(v.co.z for v in f.verts) / len(f.verts)) <= 1.495
            and (sum(v.co.y for v in f.verts) / len(f.verts)) > 0.025
            and ((sum(v.co.x for v in f.verts) / len(f.verts)) * sx) >= -0.015
            and abs(sum(v.co.x for v in f.verts) / len(f.verts)) <= 0.115
        ]
        chest_edges = list({e for f in chest_faces for e in f.edges})
        chest_verts = list({v for f in chest_faces for v in f.verts})
        plane_no = Vector((sx * (v_top_z - v_apex_z), 0.0, -v_top_half_w)).normalized()
        _bisect_subset(bm, chest_verts + chest_edges + chest_faces, Vector((0.0, 0.0, v_apex_z)), plane_no)

    uv_bm = bm.loops.layers.uv.active
    bpy.ops.mesh.select_all(action="DESELECT")

    selected = 0
    for f in bm.faces:
        n_v = len(f.verts)
        cx = sum(v.co.x for v in f.verts) / n_v
        cy = sum(v.co.y for v in f.verts) / n_v
        cz = sum(v.co.z for v in f.verts) / n_v
        if cz < split_z or cz > 1.495:
            continue
        # Exclude clean geometric front V-neck chest opening (white inner shirt sits cleanly inside).
        if cy > 0.025 and cz >= v_apex_z and abs(cx) < (cz - v_apex_z) * v_slope:
            continue
        skin_hits = 0
        for lp in f.loops:
            u, v = lp[uv_bm].uv
            px = int(max(0, min(w - 1, u * (w - 1))))
            py = int(max(0, min(h - 1, v * (h - 1))))
            if skin_mask[py, px]:
                skin_hits += 1
        if skin_hits == 0:
            f.select = True
            selected += 1

    bmesh.update_edit_mesh(body_obj.data)
    print(f"  separate_native_jacket selected_faces={selected}")
    if selected < 500:
        bpy.ops.object.mode_set(mode="OBJECT")
        raise RuntimeError(f"Expected >= 500 jacket faces on Hispanic_F_3_Busi, got {selected}")

    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    sep_objs = [o for o in bpy.context.selected_objects if o != body_obj]
    jacket = sep_objs[0]
    jacket.name = "char_jacket"
    jacket.data.name = "char_jacket"
    jacket.data.materials.clear()
    jacket.data.materials.append(jacket_mat)
    for p in jacket.data.polygons:
        p.use_smooth = True
    return jacket


def refine_hair_waves(hair_obj: bpy.types.Object) -> None:
    """Sculpt layered wavy strand clumps, subtle parting furrow, cheek lift, and feathered bob tips."""
    if hair_obj.data.shape_keys is not None:
        hair_obj.shape_key_clear()
    for v in hair_obj.data.vertices:
        co = v.co
        if co.z >= 1.62:
            if abs(co.x - 0.014) < 0.018:
                co.z -= 0.004 * (1.0 - abs(co.x - 0.014) / 0.018)
            continue
        falloff = max(0.0, min(1.0, (1.62 - co.z) / 0.24))
        rad = Vector((co.x, co.y + 0.01, 0.0))
        if rad.length < 1e-4:
            continue
        rdir = rad.normalized()
        theta = math.atan2(co.y + 0.01, co.x)
        clumps = 0.0075 * math.cos(theta * 14.0 + math.sin(co.z * 18.0) * 1.25) * falloff
        wave = 0.005 * math.sin(co.z * 32.0 + co.x * 20.0) * falloff
        tip_flare = 0.010 * (falloff * falloff)
        cheek_lift = 0.010 * falloff
        delta = cheek_lift + clumps + wave + tip_flare
        co.x += rdir.x * delta
        co.y += rdir.y * delta
        co.z -= 0.010 * (0.5 + 0.5 * math.sin(theta * 10.0)) * (falloff * falloff)
    hair_obj.data.update()
    for p in hair_obj.data.polygons:
        p.use_smooth = True


def build_aviator_sunglasses(
    arm_obj: bpy.types.Object,
    left_eye_center: Vector,
    right_eye_center: Vector,
) -> tuple[bpy.types.Object, bpy.types.Object]:
    """Build bold Vice Coast teardrop aviators with opaque smoked Fresnel lenses (clean in Clay!)."""
    mid_eye = (left_eye_center + right_eye_center) * 0.5
    eye_sep = abs(left_eye_center.x - right_eye_center.x) * 0.5
    lens_sep = max(0.034, eye_sep + 0.004)
    eye_y = mid_eye.y + 0.030
    eye_z = mid_eye.z - 0.002

    teardrop = [
        (-0.023, 0.014),
        (-0.010, 0.020),
        (0.016, 0.020),
        (0.028, 0.012),
        (0.027, -0.007),
        (0.014, -0.024),
        (-0.006, -0.025),
        (-0.021, -0.012),
        (-0.024, 0.002),
    ]

    bm_lens = bmesh.new()
    for sx in (-1.0, 1.0):
        front_vs, back_vs = [], []
        for dx, dz in teardrop:
            px = sx * (lens_sep + dx)
            curve = -0.012 * ((dx / 0.028) ** 2)
            front_vs.append(bm_lens.verts.new((px, eye_y + 0.0025 + curve, eye_z + dz)))
            back_vs.append(bm_lens.verts.new((px, eye_y - 0.0022 + curve, eye_z + dz)))
        if sx < 0:
            front_vs.reverse()
            back_vs.reverse()
        bm_lens.faces.new(front_vs)
        bm_lens.faces.new(list(reversed(back_vs)))
        for i in range(len(front_vs)):
            j = (i + 1) % len(front_vs)
            bm_lens.faces.new((front_vs[i], front_vs[j], back_vs[j], back_vs[i]))

    bmesh.ops.recalc_face_normals(bm_lens, faces=bm_lens.faces)
    uv_l = bm_lens.loops.layers.uv.new("UVMap")
    for f in bm_lens.faces:
        for lp in f.loops:
            lp[uv_l].uv = ((lp.vert.co.x + 0.08) * 6.0, (lp.vert.co.z - eye_z + 0.04) * 11.0)
    lens_me = bpy.data.meshes.new("char_sunglasses_lens")
    bm_lens.to_mesh(lens_me)
    bm_lens.free()
    lens_obj = bpy.data.objects.new("char_sunglasses_lens", lens_me)
    bpy.context.scene.collection.objects.link(lens_obj)
    # Opaque (alpha=1.0) dark mirror-smoked Fresnel glass so Clay AOV overrides cleanly (no dark cavities).
    lens_obj.data.materials.append(
        make_tinted_glass_mat(
            "mat_sunglasses_lens",
            hex_to_linear("#262e38"),
            roughness=0.05,
            ior=1.62,
            alpha=1.0,
            specular_ior_level=1.0,
        )
    )
    for p in lens_obj.data.polygons:
        p.use_smooth = True

    bm_frame = bmesh.new()

    def _add_bar(p0: Vector, p1: Vector, rad: float = 0.0024, segs: int = 8) -> None:
        vec = p1 - p0
        if vec.length < 1e-5:
            return
        rot = Vector((0.0, 0.0, 1.0)).rotation_difference(vec.normalized()).to_matrix().to_4x4()
        bmesh.ops.create_cone(
            bm_frame, cap_ends=True, segments=segs, radius1=rad, radius2=rad, depth=vec.length,
            matrix=Matrix.Translation((p0 + p1) * 0.5) @ rot,
        )

    for sx in (-1.0, 1.0):
        pts = [
            Vector((sx * (lens_sep + dx), eye_y + 0.001 - 0.012 * ((dx / 0.028) ** 2), eye_z + dz))
            for dx, dz in teardrop
        ]
        for i in range(len(pts)):
            _add_bar(pts[i], pts[(i + 1) % len(pts)], rad=0.0018, segs=6)
        _add_bar(pts[3], Vector((sx * 0.074, mid_eye.y - 0.072, eye_z + 0.006)), rad=0.0018, segs=6)

    inner_x = lens_sep - 0.023
    _add_bar(Vector((-inner_x, eye_y + 0.001, eye_z + 0.008)), Vector((inner_x, eye_y + 0.001, eye_z + 0.008)), rad=0.0020)
    _add_bar(Vector((-(lens_sep - 0.010), eye_y - 0.001, eye_z + 0.020)), Vector((lens_sep - 0.010, eye_y - 0.001, eye_z + 0.020)), rad=0.0020)

    bmesh.ops.recalc_face_normals(bm_frame, faces=bm_frame.faces)
    uv_f = bm_frame.loops.layers.uv.new("UVMap")
    for f in bm_frame.faces:
        for lp in f.loops:
            lp[uv_f].uv = ((lp.vert.co.x + 0.1) * 4.0, (lp.vert.co.z - eye_z + 0.1) * 4.0)
    frame_me = bpy.data.meshes.new("char_metal_acc")
    bm_frame.to_mesh(frame_me)
    bm_frame.free()
    frame_obj = bpy.data.objects.new("char_metal_acc", frame_me)
    bpy.context.scene.collection.objects.link(frame_obj)
    frame_obj.data.materials.append(
        make_satin_alloy_mat("mat_char_metal", hex_to_linear("#d6bd8e"), roughness=0.20, metallic=0.94)
    )
    for p in frame_obj.data.polygons:
        p.use_smooth = True

    _attach_rigid_to_bone(lens_obj, arm_obj, "Head")
    _attach_rigid_to_bone(frame_obj, arm_obj, "Head")
    return lens_obj, frame_obj


def build_smartwatch(arm_obj: bpy.types.Object) -> tuple[bpy.types.Object, bpy.types.Object]:
    """Build luxury brushed-gold smartwatch on LeftForeArm with tasteful pale-cyan night dial."""
    hand_b = arm_obj.data.bones.get("LeftHand")
    wrist = arm_obj.matrix_world @ hand_b.head_local if hand_b else Vector((-0.62, -0.05, 1.38))
    wx, wy, wz = wrist.x * 0.93, wrist.y, wrist.z

    face_rot = Euler((math.radians(-60.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4()
    face_normal = face_rot.to_3x3() @ Vector((0.0, 0.0, 1.0))
    strap_rot = Euler((0.0, math.pi * 0.5, 0.0), "XYZ").to_matrix().to_4x4()
    face_center = Vector((wx, wy, wz)) + face_normal * 0.030

    bm_case = bmesh.new()
    bmesh.ops.create_cone(
        bm_case, cap_ends=True, segments=22, radius1=0.026, radius2=0.026, depth=0.016,
        matrix=Matrix.Translation((wx, wy, wz)) @ strap_rot,
    )
    bmesh.ops.create_cone(
        bm_case, cap_ends=True, segments=24, radius1=0.020, radius2=0.019, depth=0.007,
        matrix=Matrix.Translation(face_center) @ face_rot,
    )
    bmesh.ops.recalc_face_normals(bm_case, faces=bm_case.faces)
    uv_c = bm_case.loops.layers.uv.new("UVMap")
    for f in bm_case.faces:
        for lp in f.loops:
            lp[uv_c].uv = ((lp.vert.co.x - wx + 0.05) * 8.0, (lp.vert.co.y - wy + 0.05) * 8.0)
    case_me = bpy.data.meshes.new("char_watch_case")
    bm_case.to_mesh(case_me)
    bm_case.free()
    case_obj = bpy.data.objects.new("char_watch_case", case_me)
    bpy.context.scene.collection.objects.link(case_obj)
    case_obj.data.materials.append(bpy.data.materials["mat_char_metal"])
    for p in case_obj.data.polygons:
        p.use_smooth = True
    _attach_rigid_to_bone(case_obj, arm_obj, "LeftForeArm")

    bm_dial = bmesh.new()
    bmesh.ops.create_cone(
        bm_dial, cap_ends=True, segments=20, radius1=0.0155, radius2=0.0155, depth=0.003,
        matrix=Matrix.Translation(face_center + face_normal * 0.004) @ face_rot,
    )
    bmesh.ops.recalc_face_normals(bm_dial, faces=bm_dial.faces)
    uv_d = bm_dial.loops.layers.uv.new("UVMap")
    for f in bm_dial.faces:
        for lp in f.loops:
            lp[uv_d].uv = ((lp.vert.co.x - wx + 0.02) * 20.0, (lp.vert.co.y - wy + 0.02) * 20.0)
    dial_me = bpy.data.meshes.new("char_watch_glow")
    bm_dial.to_mesh(dial_me)
    bm_dial.free()
    dial_obj = bpy.data.objects.new("char_watch_glow", dial_me)
    bpy.context.scene.collection.objects.link(dial_obj)
    dial_obj.data.materials.append(
        make_emissive_mat("mat_watch_glow", hex_to_linear("#2b4a52"), 0.14, (0.24, 0.86, 0.83, 1.0), 0.0)
    )
    _attach_rigid_to_bone(dial_obj, arm_obj, "LeftForeArm")
    return case_obj, dial_obj
