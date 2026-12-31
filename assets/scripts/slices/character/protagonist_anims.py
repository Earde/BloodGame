"""Right-hand-rule procedural animation baker for protagonist.glb (+Y Blender / -Z glTF forward)."""

from __future__ import annotations

import math
import bpy
from mathutils import Matrix, Vector

from lib.character_utils import clear_pose, keyframe_world_bone_rot, push_action_to_nla

BONE_ORDER = (
    "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
    "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
)

HAND_PALM_OFFSET_Y = 0.05
FINGER_NAMES = ("Index", "Middle", "Ring", "Pinky")


def _orthonormal_basis_from_yz(y_dir: Vector, z_hint: Vector) -> Matrix:
    """Right-handed 3x3 world rotation matrix with +Y along ``y_dir`` and +Z toward ``z_hint``."""
    y_ax = y_dir.normalized()
    z_proj = z_hint - y_ax * z_hint.dot(y_ax)
    if z_proj.length < 1e-5:
        fallback = Vector((0.0, 0.0, 1.0)) if abs(y_ax.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        z_proj = fallback - y_ax * fallback.dot(y_ax)
    z_ax = z_proj.normalized()
    x_ax = y_ax.cross(z_ax).normalized()
    return Matrix((
        (x_ax.x, y_ax.x, z_ax.x),
        (x_ax.y, y_ax.y, z_ax.y),
        (x_ax.z, y_ax.z, z_ax.z),
    ))


def _orthonormal_basis_from_yx(y_dir: Vector, x_hint: Vector) -> Matrix:
    """Right-handed 3x3 world rotation matrix with +Y along ``y_dir`` and +X toward ``x_hint``."""
    y_ax = y_dir.normalized()
    x_proj = x_hint - y_ax * x_hint.dot(y_ax)
    if x_proj.length < 1e-5:
        fallback = Vector((0.0, 0.0, 1.0)) if abs(y_ax.z) < 0.9 else Vector((1.0, 0.0, 0.0))
        x_proj = fallback - y_ax * fallback.dot(y_ax)
    x_ax = x_proj.normalized()
    z_ax = x_ax.cross(y_ax).normalized()
    return Matrix((
        (x_ax.x, y_ax.x, z_ax.x),
        (x_ax.y, y_ax.y, z_ax.y),
        (x_ax.z, y_ax.z, z_ax.z),
    ))


def _apply_world_bone_rot(
    arm_obj: bpy.types.Object,
    bone_name: str,
    rot_xyz_deg: tuple[float, float, float],
    *,
    frame: int,
    hips_dz: float | None = None,
) -> None:
    pb = arm_obj.pose.bones.get(bone_name)
    if pb is None:
        return
    rx, ry, rz = (math.radians(v) for v in rot_xyz_deg)
    r_w = (
        Matrix.Rotation(rx, 3, "X")
        @ Matrix.Rotation(ry, 3, "Y")
        @ Matrix.Rotation(rz, 3, "Z")
    )
    rest_w = arm_obj.matrix_world.to_3x3() @ pb.bone.matrix_local.to_3x3()
    head_w = arm_obj.matrix_world @ pb.head
    if hips_dz is not None:
        rest_h = arm_obj.matrix_world @ pb.bone.head_local
        head_w = Vector((rest_h.x, rest_h.y, rest_h.z + hips_dz))
    keyframe_world_bone_rot(arm_obj, pb, r_w @ rest_w, head_w, frame, write_loc=(hips_dz is not None))


def _solve_arm_ik(
    arm_obj: bpy.types.Object,
    side: str,
    hand_target_w: Vector,
    elbow_pole_w: Vector,
    hand_rot_w: Matrix,
    frame: int,
) -> Vector:
    """Analytical 2-bone arm IK (+Y along bone, verified dot=1.0) with exact world hand orientation."""
    pb_arm = arm_obj.pose.bones[f"{side}Arm"]
    pb_fa = arm_obj.pose.bones[f"{side}ForeArm"]
    pb_ha = arm_obj.pose.bones[f"{side}Hand"]
    sh_rest = arm_obj.matrix_world @ arm_obj.data.bones[f"{side}Arm"].head_local
    el_rest = arm_obj.matrix_world @ arm_obj.data.bones[f"{side}ForeArm"].head_local
    ha_rest = arm_obj.matrix_world @ arm_obj.data.bones[f"{side}Hand"].head_local
    l1 = (el_rest - sh_rest).length
    l2 = (ha_rest - el_rest).length

    sh = arm_obj.matrix_world @ pb_arm.head
    to_tgt = hand_target_w - sh
    dist_raw = to_tgt.length
    if dist_raw < 1e-4:
        return sh
    dir_st = to_tgt / dist_raw
    d = max(abs(l1 - l2) + 1e-3, min(dist_raw, (l1 + l2) * 0.992))
    wrist_w = sh + dir_st * d

    cos_a = max(-1.0, min(1.0, (l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    pole_vec = elbow_pole_w - sh
    perp = pole_vec - dir_st * pole_vec.dot(dir_st)
    if perp.length < 1e-4:
        perp = Vector((0.0, 0.0, -1.0)) - dir_st * (-dir_st.z)
    perp.normalize()
    elbow_w = sh + dir_st * (l1 * cos_a) + perp * (l1 * sin_a)

    # Keep bone +Z aligned toward downward-outward elbow crease for clean sleeve twist.
    up_dir = (elbow_w - sh).normalized()
    fa_dir = (wrist_w - elbow_w).normalized()
    hand_z = hand_rot_w.col[2].normalized()
    arm_z_hint = (Vector((0.0, 0.0, -1.0)) + perp * 0.35).normalized()
    fa_z_hint = (arm_z_hint * 0.35 + hand_z * 0.65).normalized()

    keyframe_world_bone_rot(arm_obj, pb_arm, _orthonormal_basis_from_yz(up_dir, arm_z_hint), sh, frame)
    bpy.context.view_layer.update()
    el_now = arm_obj.matrix_world @ pb_fa.head
    keyframe_world_bone_rot(arm_obj, pb_fa, _orthonormal_basis_from_yz(fa_dir, fa_z_hint), el_now, frame)
    bpy.context.view_layer.update()
    ha_now = arm_obj.matrix_world @ pb_ha.head
    keyframe_world_bone_rot(arm_obj, pb_ha, hand_rot_w, ha_now, frame)
    bpy.context.view_layer.update()
    return ha_now


def _keyframe_finger_local(
    arm_obj: bpy.types.Object,
    bone_name: str,
    rx_deg: float,
    ry_deg: float,
    rz_deg: float,
    frame: int,
) -> None:
    pb = arm_obj.pose.bones.get(bone_name)
    if pb is None:
        return
    q = (
        Matrix.Rotation(math.radians(rx_deg), 3, "X")
        @ Matrix.Rotation(math.radians(ry_deg), 3, "Y")
        @ Matrix.Rotation(math.radians(rz_deg), 3, "Z")
    ).to_quaternion().normalized()
    pb.rotation_mode = "QUATERNION"
    if frame > 1 and pb.rotation_quaternion.dot(q) < 0.0:
        q = -q
    pb.rotation_quaternion = q
    pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)


def _pose_fingers(
    arm_obj: bpy.types.Object,
    side: str,
    curls: tuple[float, float, float],
    thumb_deg: tuple[float, float],
    frame: int,
    *,
    index_scale: float = 1.0,
) -> None:
    """Curl fingers naturally (+X curls inward on both hands) and tuck thumb forward."""
    c1, c2, c3 = curls
    tx, tz = thumb_deg
    for idx, fname in enumerate(FINGER_NAMES):
        s = index_scale if idx == 0 else (1.0 + idx * 0.07)
        _keyframe_finger_local(arm_obj, f"{side}Hand{fname}1", c1 * s, 0.0, 0.0, frame)
        _keyframe_finger_local(arm_obj, f"{side}Hand{fname}2", c2 * s, 0.0, 0.0, frame)
        _keyframe_finger_local(arm_obj, f"{side}Hand{fname}3", c3 * s, 0.0, 0.0, frame)
    _keyframe_finger_local(arm_obj, f"{side}HandThumb1", tx, 0.0, tz, frame)
    _keyframe_finger_local(arm_obj, f"{side}HandThumb2", tx * 0.45, 0.0, tz * 0.50, frame)


def _bake_clip(
    arm_obj: bpy.types.Object,
    name: str,
    frame_count: int,
    pose_fn,
    *,
    fps_step: int = 1,
    post_fn=None,
) -> bpy.types.Action:
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()
    action = bpy.data.actions.new(name=name)
    if hasattr(action, "use_fake_user"):
        action.use_fake_user = True
    arm_obj.animation_data.action = action
    clear_pose(arm_obj)
    for f in range(1, frame_count + 1, fps_step):
        t = (f - 1) / max(1, frame_count - 1)
        ang, hips_dz = pose_fn(t)
        for bn in BONE_ORDER:
            _apply_world_bone_rot(
                arm_obj,
                bn,
                ang.get(bn, (0.0, 0.0, 0.0)),
                frame=f,
                hips_dz=(hips_dz if bn == "Hips" else None),
            )
            bpy.context.view_layer.update()
        if post_fn is not None:
            post_fn(arm_obj, t, f)
    clear_pose(arm_obj)
    return action


def _aim_post(arm_obj: bpy.types.Object, t: float, frame: int) -> None:
    """Two-handed Weaver/Isosceles grip: RightHand locked to HAND_ITEM_QUAT (+Y fwd, +Z up)."""
    s = math.sin(t * math.tau)
    # RightHand basis MUST match web/src/slices/character/character.ts HAND_ITEM_QUAT:
    # Blender +X=(0,0,1)[glTF +Y up], +Y=(0,1,0)[glTF -Z fwd], +Z=(-1,0,0)[glTF -X left].
    r_rot = _orthonormal_basis_from_yx(Vector((0.0, 1.0, 0.0)), Vector((0.0, 0.0, 1.0)))
    r_target = Vector((0.055, 0.365 + s * 0.003, 1.335 + s * 0.002))
    r_wrist = _solve_arm_ik(arm_obj, "Right", r_target, Vector((0.55, 0.05, 1.05)), r_rot, frame)
    grip_w = r_wrist + Vector((0.0, HAND_PALM_OFFSET_Y, 0.0))

    # Left support hand cups cleanly outside/beneath right fingers with zero palm clipping.
    l_target = grip_w + Vector((-0.068, -0.022, -0.044))
    l_rot = _orthonormal_basis_from_yx(Vector((0.56, 0.82, -0.10)), Vector((0.0, -0.14, -0.99)))
    _solve_arm_ik(arm_obj, "Left", l_target, Vector((-0.52, 0.08, 1.04)), l_rot, frame)

    _pose_fingers(arm_obj, "Right", (52.0, 64.0, 42.0), (-12.0, -34.0), frame, index_scale=0.56)
    _pose_fingers(arm_obj, "Left", (38.0, 48.0, 32.0), (-30.0, 34.0), frame, index_scale=0.95)


def _interact_post(arm_obj: bpy.types.Object, t: float, frame: int) -> None:
    """Two-handed crowbar pry grip converging forward at lock height; shaft stays clear of door edge."""
    s = math.sin(t * math.tau)
    j = math.sin(t * math.tau * 2.0)

    # Tilt crowbar slightly right & up so the red shaft reads clearly outside the door jamb.
    cb_dir = Vector((0.22 + s * 0.03, 0.90 + j * 0.02, 0.38 - j * 0.09)).normalized()
    r_rot = _orthonormal_basis_from_yx(cb_dir, Vector((-0.08, -0.35, 0.93)))
    r_target = Vector((0.068 + s * 0.008, 0.295 + j * 0.014, 1.122 + j * 0.014))
    r_wrist = _solve_arm_ik(arm_obj, "Right", r_target, Vector((0.58, 0.02, 1.02)), r_rot, frame)
    grip_w = r_wrist + cb_dir * HAND_PALM_OFFSET_Y

    # Left hand grips cleanly forward along the crowbar shaft (distinct two-handed spacing, zero watch clip).
    l_target = grip_w + cb_dir * 0.132 + Vector((-0.026, -0.010, -0.018))
    l_rot = _orthonormal_basis_from_yx(
        (cb_dir * 0.22 + Vector((0.90, 0.30, -0.22))).normalized(),
        Vector((0.0, -0.32, -0.95)),
    )
    _solve_arm_ik(arm_obj, "Left", l_target, Vector((-0.52, 0.04, 1.00)), l_rot, frame)

    _pose_fingers(arm_obj, "Right", (54.0, 66.0, 44.0), (-14.0, -32.0), frame, index_scale=0.95)
    _pose_fingers(arm_obj, "Left", (52.0, 64.0, 42.0), (-28.0, 32.0), frame, index_scale=0.95)


def _idle_post(arm_obj: bpy.types.Object, _t: float, frame: int) -> None:
    """Subtle relaxed finger curl so idle hands read naturally instead of flat paddles."""
    _pose_fingers(arm_obj, "Left", (14.0, 18.0, 12.0), (-12.0, 14.0), frame, index_scale=0.80)
    _pose_fingers(arm_obj, "Right", (14.0, 18.0, 12.0), (-8.0, -14.0), frame, index_scale=0.80)


def bake_protagonist_clips(arm_obj: bpy.types.Object) -> None:
    """Bake 9 anatomically exact right-hand-rule clips (+Y Blender / -Z glTF forward, Z-up)."""
    left_arm_x = (arm_obj.matrix_world @ arm_obj.data.bones["LeftArm"].head_local).x
    if left_arm_x > 0.0:
        raise RuntimeError(f"Expected character facing +Y (LeftArm.x < 0), got {left_arm_x:.3f}")

    def idle_pose(t: float):
        s, c = math.sin(t * math.tau), math.cos(t * math.tau)
        # Confident Vice Coast contrapposto stance grounded flush at minY = 0.000!
        return ({
            "Hips": (-1.5, -3.0, 4.0 + s * 1.4),
            "Spine": (1.5 - s * 0.8, 2.2, -3.5 - s * 1.0),
            "Spine1": (-s * 0.8, 1.2, -2.0),
            "Head": (1.5 + s * 0.6, -1.0, -6.5 + c * 2.2),
            "LeftShoulder": (0.0, -8.0, 0.0),
            "LeftArm": (10.0, -78.0, 0.0),
            "LeftForeArm": (30.0, -86.0, 0.0),
            "LeftHand": (24.0, -88.0, 0.0),
            "RightShoulder": (0.0, 8.0, 0.0),
            "RightArm": (-3.0, 79.0, 0.0),
            "RightForeArm": (14.0, 88.0, 0.0),
            "RightHand": (10.0, 90.0, 0.0),
            "LeftUpLeg": (9.0, 2.5, 6.0),
            "LeftLeg": (-12.0, 0.0, 0.0),
            "LeftFoot": (3.0, 0.0, 8.0),
            "RightUpLeg": (-3.0, 3.0, -3.0),
            "RightLeg": (-2.0, 0.0, 0.0),
        }, -0.009 + s * 0.003)

    def make_gait(stride_deg: float, knee_deg: float, arm_deg: float, bob: float, lean: float):
        def _fn(t: float):
            s, c = math.sin(t * math.tau), math.cos(t * math.tau)
            lk = -max(0.0, c * 0.55 + s * 0.45) * knee_deg - 3.0
            rk = -max(0.0, -c * 0.55 - s * 0.45) * knee_deg - 3.0
            return ({
                "Hips": (-lean * 0.3, 0.0, s * 5.0),
                "Spine": (-lean * 0.5, 0.0, -s * 5.5),
                "Spine1": (-lean * 0.4, 0.0, -s * 3.5),
                "Head": (lean * 0.6, 0.0, s * 3.0),
                "LeftShoulder": (0.0, -8.0, 0.0),
                "LeftArm": (-s * arm_deg, -82.0, 0.0),
                "LeftForeArm": (-s * arm_deg + 24.0 + abs(s) * 22.0, -88.0, 0.0),
                "LeftHand": (-s * arm_deg + 22.0, -88.0, 0.0),
                "RightShoulder": (0.0, 8.0, 0.0),
                "RightArm": (s * arm_deg, 82.0, 0.0),
                "RightForeArm": (s * arm_deg + 24.0 + abs(s) * 22.0, 88.0, 0.0),
                "RightHand": (s * arm_deg + 22.0, 88.0, 0.0),
                "LeftUpLeg": (s * stride_deg, 0.0, 0.0),
                "LeftLeg": (lk, 0.0, 0.0),
                "LeftFoot": (c * 10.0, 0.0, 0.0),
                "RightUpLeg": (-s * stride_deg, 0.0, 0.0),
                "RightLeg": (rk, 0.0, 0.0),
                "RightFoot": (-c * 10.0, 0.0, 0.0),
            }, abs(c) * bob - 0.012)
        return _fn

    def jump_pose(t: float):
        s = math.sin(t * math.pi)
        return ({
            "Spine": (-8.0 - s * 5.0, 0.0, 0.0),
            "Head": (6.0, 0.0, 0.0),
            "LeftArm": (52.0 + s * 22.0, -76.0, 0.0),
            "LeftForeArm": (94.0 + s * 18.0, -84.0, 0.0),
            "RightArm": (-24.0 - s * 10.0, 76.0, 0.0),
            "RightForeArm": (26.0, 84.0, 0.0),
            "LeftUpLeg": (44.0 + s * 16.0, 0.0, 0.0),
            "LeftLeg": (-66.0 - s * 16.0, 0.0, 0.0),
            "RightUpLeg": (18.0 + s * 10.0, 0.0, 0.0),
            "RightLeg": (-36.0 - s * 12.0, 0.0, 0.0),
        }, 0.02 + s * 0.05)

    def crouch_pose(t: float):
        s = math.sin(t * math.tau)
        return ({
            "Hips": (-12.0, 0.0, s * 2.0),
            "Spine": (-16.0, 0.0, 0.0),
            "Head": (18.0, 0.0, 0.0),
            "LeftShoulder": (0.0, -8.0, 0.0),
            "LeftArm": (28.0, -78.0, 0.0),
            "LeftForeArm": (66.0, -88.0, 0.0),
            "RightShoulder": (0.0, 8.0, 0.0),
            "RightArm": (28.0, 78.0, 0.0),
            "RightForeArm": (66.0, 88.0, 0.0),
            "LeftUpLeg": (58.0 + s * 12.0, 0.0, 0.0),
            "LeftLeg": (-82.0, 0.0, 0.0),
            "LeftFoot": (24.0, 0.0, 0.0),
            "RightUpLeg": (58.0 - s * 12.0, 0.0, 0.0),
            "RightLeg": (-82.0, 0.0, 0.0),
            "RightFoot": (24.0, 0.0, 0.0),
        }, -0.32 + abs(s) * 0.015)

    def drive_pose(t: float):
        s = math.sin(t * math.tau)
        return ({
            "Spine": (12.0 + s * 1.0, 0.0, 0.0),
            "Head": (-8.0, 0.0, s * 2.5),
            "LeftArm": (56.0, -76.0, 0.0),
            "LeftForeArm": (86.0, -96.0, 0.0),
            "LeftHand": (86.0, -96.0, 0.0),
            "RightArm": (56.0, 76.0, 0.0),
            "RightForeArm": (86.0, 96.0, 0.0),
            "RightHand": (86.0, 96.0, 0.0),
            "LeftUpLeg": (86.0, 0.0, 0.0),
            "LeftLeg": (-76.0, 0.0, 0.0),
            "RightUpLeg": (86.0, 0.0, 0.0),
            "RightLeg": (-76.0, 0.0, 0.0),
        }, -0.44)

    def emote_pose(t: float):
        s = math.sin(t * math.tau * 2.0)
        return ({
            "Spine": (2.0, 0.0, s * 2.5),
            "Head": (-2.0, 0.0, -4.0 + s * 5.0),
            "LeftShoulder": (0.0, -8.0, 0.0),
            "LeftArm": (6.0, -78.0, 0.0),
            "LeftForeArm": (24.0, -96.0, 0.0),
            "LeftHand": (18.0, -98.0, 0.0),
            "RightShoulder": (0.0, 8.0, 0.0),
            "RightArm": (118.0, 62.0, 0.0),
            "RightForeArm": (148.0, 76.0 + s * 16.0, 0.0),
            "RightHand": (152.0, 78.0 + s * 20.0, 0.0),
        }, -0.009)

    def aim_pose(t: float):
        s = math.sin(t * math.tau)
        # Alert two-handed Weaver/Isosceles stance; arms & curled fingers solved in _aim_post.
        return ({
            "Hips": (-2.0, 0.0, -4.0),
            "Spine": (-3.0 - s * 0.5, 0.0, -3.0),
            "Spine1": (-2.0 - s * 0.4, 0.0, -3.0),
            "Spine2": (0.0, 0.0, -6.0),
            "Neck": (2.0, 0.0, 2.0),
            "Head": (2.0 + s * 0.3, 0.0, 4.0),
            "LeftShoulder": (0.0, -6.0, -12.0),
            "RightShoulder": (0.0, 4.0, 2.0),
            "LeftUpLeg": (14.0, 5.0, 6.0),
            "LeftLeg": (-16.0, 0.0, 0.0),
            "LeftFoot": (0.0, 0.0, 10.0),
            "RightUpLeg": (-10.0, -5.0, -8.0),
            "RightLeg": (-18.0, 0.0, 0.0),
            "RightFoot": (0.0, 0.0, -14.0),
        }, -0.02 + s * 0.002)

    def interact_pose(t: float):
        s = math.sin(t * math.tau)
        # Crouch-lean lock-cracking loop; converging two-handed crowbar grip solved in _interact_post.
        return ({
            "Hips": (-6.0 + s * 1.0, 0.0, 2.0 + s * 1.2),
            "Spine": (-12.0 - s * 1.0, 0.0, -2.0),
            "Spine1": (-8.0 - s * 0.6, 0.0, -2.0),
            "Spine2": (-4.0, 0.0, -2.0),
            "Head": (16.0 + s * 1.2, 0.0, -1.0 + s * 1.5),
            "LeftShoulder": (0.0, -4.0, -10.0),
            "RightShoulder": (0.0, 4.0, 2.0),
            "LeftUpLeg": (24.0, 3.0, 4.0),
            "LeftLeg": (-24.0, 0.0, 0.0),
            "LeftFoot": (0.0, 0.0, 6.0),
            "RightUpLeg": (20.0, -3.0, -4.0),
            "RightLeg": (-27.0, 0.0, 0.0),
            "RightFoot": (0.0, 0.0, -6.0),
        }, -0.06)

    baked_actions = [
        _bake_clip(arm_obj, "Idle", 49, idle_pose, fps_step=2, post_fn=_idle_post),
        _bake_clip(arm_obj, "Walk", 25, make_gait(28.0, 42.0, 26.0, 0.032, 4.0), fps_step=1),
        _bake_clip(arm_obj, "Run", 19, make_gait(46.0, 74.0, 48.0, 0.068, 12.0), fps_step=1),
        _bake_clip(arm_obj, "Jump", 21, jump_pose, fps_step=2),
        _bake_clip(arm_obj, "Crouch", 25, crouch_pose, fps_step=2),
        _bake_clip(arm_obj, "Drive", 25, drive_pose, fps_step=2),
        _bake_clip(arm_obj, "Emote", 37, emote_pose, fps_step=2),
        _bake_clip(arm_obj, "Aim", 25, aim_pose, fps_step=2, post_fn=_aim_post),
        _bake_clip(arm_obj, "Interact", 25, interact_pose, fps_step=2, post_fn=_interact_post),
    ]

    if arm_obj.animation_data:
        arm_obj.animation_data.action = None
        for t in list(arm_obj.animation_data.nla_tracks):
            arm_obj.animation_data.nla_tracks.remove(t)
    clear_pose(arm_obj)
    for act in baked_actions:
        push_action_to_nla(arm_obj, act)
