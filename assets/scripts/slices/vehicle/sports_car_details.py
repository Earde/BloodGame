"""Detail geometry and normal-smoothing helpers for the hero sports car builder."""

from __future__ import annotations

import math

import bmesh
import bpy
import mathutils
import numpy as np

from lib.blender_utils import apply_bevel_and_weighted_normals, decimate_object
from lib.pbr_materials import clean_weld_and_normals, ensure_node_tree
from lib.texture_utils import hex_rgb_srgb, pack_rgb_png

_PLATE_FONT: dict[str, tuple[str, ...]] = {
    "V": ("10001", "10001", "10001", "10001", "10001", "01010", "00100"), "I": ("01110", "00100", "00100", "00100", "00100", "00100", "01110"),
    "C": ("01110", "10001", "10000", "10000", "10000", "10001", "01110"), "E": ("11111", "10000", "10000", "11110", "10000", "10000", "11111"),
    "O": ("01110", "10001", "10001", "10001", "10001", "10001", "01110"), "A": ("01110", "10001", "10001", "11111", "10001", "10001", "10001"),
    "S": ("01111", "10000", "10000", "01110", "00001", "00001", "11110"), "T": ("11111", "00100", "00100", "00100", "00100", "00100", "00100"),
    "8": ("01110", "10001", "10001", "01110", "10001", "10001", "01110"), "6": ("01110", "10000", "10000", "11110", "10001", "10001", "01110"),
    " ": ("00000", "00000", "00000", "00000", "00000", "00000", "00000"),
}


def link_bm(name: str, bm: bmesh.types.BMesh, smooth: bool = False) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    obj.data.update()
    return obj


def _add_beveled_box(
    bm: bmesh.types.BMesh, center: tuple[float, float, float], size: tuple[float, float, float],
    bevel_width: float = 0.008, segments: int = 2, rot_x: float = 0.0,
) -> None:
    xf = mathutils.Matrix.Translation(center)
    if abs(rot_x) > 1e-6:
        xf = xf @ mathutils.Matrix.Rotation(rot_x, 4, "X")
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((*size, 1.0)))["verts"])
    edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
    if bevel_width > 0.0:
        bmesh.ops.bevel(bm, geom=edges, offset=min(bevel_width, min(size) * 0.42), segments=max(1, segments), profile=0.5, affect="EDGES", clamp_overlap=True)


def _add_tapered_diffuser_strake(bm: bmesh.types.BMesh, cx: float) -> None:
    hw = 0.008
    profile = [(-2.055, 0.258), (-2.132, 0.272), (-2.155, 0.362), (-2.142, 0.408), (-2.055, 0.415)]
    left_v = [bm.verts.new((cx - hw, y, z)) for y, z in profile]
    right_v = [bm.verts.new((cx + hw, y, z)) for y, z in profile]
    bm.faces.new(left_v[::-1])
    bm.faces.new(right_v)
    n = len(profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((left_v[i], left_v[j], right_v[j], right_v[i]))
    vset = set(left_v) | set(right_v)
    edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
    bmesh.ops.bevel(bm, geom=edges, offset=0.0028, segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)


def build_rear_license_plate_panel() -> bpy.types.Object:
    bm = bmesh.new()
    z_c, y_c, slope, n_x, pw, ph, iw, ih, recess_d, frame_f = 0.624, -2.207, 0.33, 12, 0.44, 0.108, 0.394, 0.078, 0.004, 0.014
    inv = 1.0 / math.hypot(1.0, slope)
    _pt = lambda x, dz, off_n: (x, y_c + slope * dz + 0.08 * (x * x) - inv * off_n, z_c + dz + slope * inv * off_n)

    def _add_curved_strip(x0: float, x1: float, dz0: float, dz1: float, d_back: float, d_front: float, segs: int, bev: float) -> None:
        fb, ft, bb, bt = [], [], [], []
        for i in range(segs + 1):
            x = x0 + (x1 - x0) * (i / float(segs))
            fb.append(bm.verts.new(_pt(x, dz0, d_front))); ft.append(bm.verts.new(_pt(x, dz1, d_front)))
            bb.append(bm.verts.new(_pt(x, dz0, d_back))); bt.append(bm.verts.new(_pt(x, dz1, d_back)))
        for i in range(segs):
            bm.faces.new((fb[i], fb[i + 1], ft[i + 1], ft[i])); bm.faces.new((bt[i], bt[i + 1], bb[i + 1], bb[i]))
            bm.faces.new((ft[i], ft[i + 1], bt[i + 1], bt[i])); bm.faces.new((bb[i], bb[i + 1], fb[i + 1], fb[i]))
        bm.faces.new((bb[0], fb[0], ft[0], bt[0])); bm.faces.new((fb[-1], bb[-1], bt[-1], ft[-1]))
        if bev > 0.0:
            vset = set(fb) | set(ft) | set(bb) | set(bt)
            edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset and len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(25.0)]
            if edges:
                bmesh.ops.bevel(bm, geom=edges, offset=bev, segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)

    # Build solid curved backplate + chamfered 4-rail frame; textured car_plate sits proud of recess.
    _add_curved_strip(-iw * 0.505, iw * 0.505, -ih * 0.505, ih * 0.505, -0.012, recess_d, n_x, 0.0015)
    _add_curved_strip(-pw * 0.5, pw * 0.5, ih * 0.5, ph * 0.5, -0.010, frame_f, n_x, 0.0032)
    _add_curved_strip(-pw * 0.5, pw * 0.5, -ph * 0.5, -ih * 0.5, -0.010, frame_f, n_x, 0.0032)
    _add_curved_strip(-pw * 0.5, -iw * 0.5, -ih * 0.5, ih * 0.5, -0.010, frame_f, 1, 0.0030)
    _add_curved_strip(iw * 0.5, pw * 0.5, -ih * 0.5, ih * 0.5, -0.010, frame_f, 1, 0.0030)
    return link_bm("rear_license_plate_panel", bm, smooth=True)


def _draw_plate_text(img: np.ndarray, text: str, y0: int, scale: int, col: np.ndarray, gap: int = 1) -> None:
    cx = (img.shape[1] - (len(text) * (5 + gap) - gap) * scale) // 2
    for ch in text:
        for ry, row in enumerate(_PLATE_FONT.get(ch, _PLATE_FONT[" "])):
            for rx, bit in enumerate(row):
                if bit == "1":
                    img[y0 + ry * scale : y0 + (ry + 1) * scale, cx + rx * scale : cx + (rx + 1) * scale] = col
        cx += (5 + gap) * scale


def make_license_plate_material() -> bpy.types.Material:
    """Create Miami-sunset retro 'VICE COAST / VC 86' license plate material with packed PNG."""
    h, w = 160, 512
    ys, xs = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None], np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    top_col, mid_col, low_col = hex_rgb_srgb("#e07c70"), hex_rgb_srgb("#e8b688"), hex_rgb_srgb("#dce8e2")
    t1, t2 = np.clip(ys / 0.58, 0.0, 1.0)[:, :, None], np.clip((ys - 0.58) / 0.42, 0.0, 1.0)[:, :, None]
    canvas = np.where((ys < 0.58)[:, :, None], top_col * (1.0 - t1) + mid_col * t1, mid_col * (1.0 - t2) + low_col * t2)
    dist = np.hypot((xs - 0.50) * (w / float(h)), ys - 0.56)
    canvas = np.where(((dist < 0.36) & (ys < 0.72))[:, :, None], hex_rgb_srgb("#f2c86c"), canvas)
    canvas[int(h * 0.76) : int(h * 0.87), :], canvas[int(h * 0.87) :, :] = hex_rgb_srgb("#3b8a88"), hex_rgb_srgb("#234959")
    for m, t, c in ((0, 6, hex_rgb_srgb("#e6dfd2")), (6, 4, hex_rgb_srgb("#1c4a54"))):
        canvas[m : m + t, m : w - m] = canvas[h - m - t : h - m, m : w - m] = c
        canvas[m : h - m, m : m + t] = canvas[m : h - m, w - m - t : w - m] = c
    _draw_plate_text(canvas, "VICE COAST", 16, 4, hex_rgb_srgb("#163946"), gap=2)
    _draw_plate_text(canvas, "VC 86", 57, 10, hex_rgb_srgb("#e8e0cf"), gap=3)
    _draw_plate_text(canvas, "VC 86", 54, 10, hex_rgb_srgb("#102838"), gap=3)
    img = pack_rgb_png("car_plate_diff", np.flipud(np.clip(canvas, 0.0, 1.0)), colorspace="sRGB", flip_y=True, verify=True)
    mat = bpy.data.materials.new(name="mat_car_plate")
    nt = ensure_node_tree(mat)
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value, bsdf.inputs["Metallic"].default_value = 0.36, 0.14
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def build_rear_license_plate_graphic(mat: bpy.types.Material) -> bpy.types.Object:
    """Build a 24-tri curved front plate quad with clean [0..1] UVs proud of the trim backplate."""
    z_c, y_c, slope, n_x, iw, ih, off_n = 0.624, -2.207, 0.33, 12, 0.390, 0.075, 0.0068
    inv = 1.0 / math.hypot(1.0, slope)
    ny, nz = -inv, slope * inv
    _pt = lambda x, dz: (x, y_c + slope * dz + 0.08 * (x * x) + ny * off_n, z_c + dz + nz * off_n)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    bot = [bm.verts.new(_pt(-iw * 0.5 + iw * (i / float(n_x)), -ih * 0.5)) for i in range(n_x + 1)]
    top = [bm.verts.new(_pt(-iw * 0.5 + iw * (i / float(n_x)), ih * 0.5)) for i in range(n_x + 1)]
    for i in range(n_x):
        u0, u1 = i / float(n_x), (i + 1) / float(n_x)
        f = bm.faces.new((bot[i], bot[i + 1], top[i + 1], top[i]))
        for lp, uv_pt in zip(f.loops, ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))):
            lp[uv].uv = uv_pt
    bm.normal_update()
    if any(f.normal.y > 0.0 for f in bm.faces):
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    me = bpy.data.meshes.new("car_plate")
    bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new("car_plate", me)
    bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons: p.use_smooth = True
    obj.data.materials.append(mat); obj.data.update()
    return obj


def separate_wheel_barrels(rim_objs: list[bpy.types.Object], target_tris: int = 360) -> list[bpy.types.Object]:
    """Peel deep inner cylindrical wheel barrels out of wheel* meshes with satin roughness (0.36)."""
    barrel_mat = bpy.data.materials.get("mat_wheel_barrel")
    if barrel_mat is None:
        barrel_mat = bpy.data.materials.new(name="mat_wheel_barrel")
        nt = ensure_node_tree(barrel_mat)
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (0.045, 0.052, 0.065, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.36
        bsdf.inputs["Metallic"].default_value = 0.80
    barrels: list[bpy.types.Object] = []
    for o in list(rim_objs):
        if not o.name.lower().startswith("wheel") or len(o.data.vertices) < 12:
            continue
        vs = [v.co for v in o.data.vertices]
        x_max, cy, cz = max(abs(v.x) for v in vs), (min(v.y for v in vs) + max(v.y for v in vs)) * 0.5, (min(v.z for v in vs) + max(v.z for v in vs)) * 0.5
        bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(o.data)
        victims = [f for f in bm.faces if math.hypot(f.calc_center_median().y - cy, f.calc_center_median().z - cz) >= 0.252 and (x_max - abs(f.calc_center_median().x)) >= 0.055]
        if not victims:
            bpy.ops.object.mode_set(mode="OBJECT"); continue
        bpy.ops.mesh.select_all(action="DESELECT")
        for f in victims: f.select = True
        bmesh.update_edit_mesh(o.data); bpy.ops.mesh.separate(type="SELECTED"); bpy.ops.object.mode_set(mode="OBJECT")
        for bo in (x for x in bpy.context.selected_objects if x != o):
            bo.name = f"wheel_barrel_{o.name.lower()}"
            clean_weld_and_normals(bo, merge_dist=0.0005, recalc_normals=True)
            decimate_object(bo, target_tris, preserve_sharp=False)
            bo.data.materials.clear()
            bo.data.materials.append(barrel_mat)
            barrels.append(bo)
    return barrels


def build_taillight_vent_louvers() -> bpy.types.Object:
    """Build chamfered satin-graphite louver fins & ribs inside the rear taillight vent openings."""
    bm = bmesh.new()

    def _vent_y(ax: float) -> float:
        return -2.144 + 1.05 * (max(0.0, ax - 0.43) ** 2)

    for sx in (-1.0, 1.0):
        for z_c, x_lo, x_hi in ((0.790, 0.44, 0.67), (0.816, 0.41, 0.66), (0.842, 0.38, 0.65), (0.868, 0.35, 0.62)):
            segs, h_f, h_b, y_off_f, y_off_b = 6, 0.0042, 0.0055, -0.006, 0.022
            f_bot, f_top, b_bot, b_top = [], [], [], []
            for i in range(segs + 1):
                ax = x_lo + (x_hi - x_lo) * (i / float(segs))
                y0, x = _vent_y(ax), sx * ax
                f_bot.append(bm.verts.new((x, y0 + y_off_f, z_c - h_f))); f_top.append(bm.verts.new((x, y0 + y_off_f, z_c + h_f)))
                b_bot.append(bm.verts.new((x, y0 + y_off_b, z_c - h_b + 0.003))); b_top.append(bm.verts.new((x, y0 + y_off_b, z_c + h_b + 0.003)))
            for i in range(segs):
                bm.faces.new((f_bot[i], f_bot[i + 1], f_top[i + 1], f_top[i]))
                bm.faces.new((b_top[i], b_top[i + 1], b_bot[i + 1], b_bot[i]))
                bm.faces.new((f_top[i], f_top[i + 1], b_top[i + 1], b_top[i]))
                bm.faces.new((b_bot[i], b_bot[i + 1], f_bot[i + 1], f_bot[i]))
            bm.faces.new((b_bot[0], f_bot[0], f_top[0], b_top[0]))
            bm.faces.new((f_bot[-1], b_bot[-1], b_top[-1], f_top[-1]))
        for ax_rib in (0.49, 0.59):
            _add_beveled_box(bm, (sx * ax_rib, _vent_y(ax_rib) + 0.004, 0.829), (0.008, 0.022, 0.098), bevel_width=0.002, segments=1)
    return link_bm("taillight_vent_louvers", bm, smooth=False)


def build_windshield_header_seal() -> bpy.types.Object:
    """Build a continuous curved trim arch sealing the windshield top-header / A-pillar seam."""
    bm = bmesh.new()
    segs = 18
    x_max = 0.625
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(segs + 1):
        t = -1.0 + 2.0 * (i / float(segs))
        x = t * x_max
        ax = abs(x)
        # Measured body header edge and glass top edge arch smoothly downward toward A-pillars.
        z_body = 1.213 - 0.195 * (x * x)
        z_glass = 1.193 - 0.195 * (x * x)
        y_body = 0.212 + 0.12 * (max(0.0, ax - 0.34) ** 1.6)
        y_glass = 0.308 + 0.04 * (x * x)
        prof = [
            (x, y_body - 0.024, z_body + 0.011),
            (x, y_glass + 0.018, z_glass + 0.004),
            (x, y_glass + 0.016, z_glass - 0.014),
            (x, y_body - 0.024, z_body - 0.020),
        ]
        rings.append([bm.verts.new(p) for p in prof])
    for i in range(segs):
        a, b = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((a[k], a[kn], b[kn], b[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    return link_bm("windshield_header_seal", bm, smooth=True)


def build_headlight_reflector_bowls(
    proj_specs: list[tuple[float, float, float, float]],
    drl_spines: dict[float, list[mathutils.Vector]],
) -> bpy.types.Object:
    """Build bright chrome stepped projector shrouds & swept reflector bowls (merged into car_rims)."""
    bm = bmesh.new()
    segs = 24
    for cx, y_front, cz, r_lens in proj_specs:
        sx = 1.0 if cx >= 0.0 else -1.0
        prof = [
            (r_lens + 0.019, y_front - 0.042), (r_lens + 0.021, y_front - 0.002), (r_lens + 0.013, y_front + 0.007),
            (r_lens + 0.002, y_front + 0.002), (r_lens + 0.001, y_front - 0.024), (r_lens * 0.55, y_front - 0.040),
        ]
        rings = [[bm.verts.new((cx + math.cos(2.0 * math.pi * i / segs) * rad, yy, cz + math.sin(2.0 * math.pi * i / segs) * rad)) for i in range(segs)] for rad, yy in prof]
        for k in range(len(rings) - 1):
            r0, r1 = rings[k], rings[k + 1]
            for i in range(segs):
                j = (i + 1) % segs; bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
        center_v = bm.verts.new((cx, y_front - 0.046, cz))
        for i in range(segs):
            bm.faces.new((rings[-1][i], rings[-1][(i + 1) % segs], center_v))
        spine = drl_spines.get(sx)
        if spine and len(spine) >= 3:
            trough_rings = []
            for idx, p in enumerate(spine):
                t = idx / float(len(spine) - 1)
                w_in, w_out = 0.028 + 0.016 * (1.0 - t), 0.022 + 0.012 * (1.0 - t)
                prof_pts = [
                    (p.x - sx * w_in, p.y - 0.006, p.z - 0.018), (p.x - sx * (w_in * 0.35), p.y - 0.020, p.z - 0.006),
                    (p.x + sx * (w_out * 0.35), p.y - 0.020, p.z + 0.004), (p.x + sx * w_out, p.y - 0.002, p.z + 0.018),
                    (p.x + sx * w_out, p.y - 0.028, p.z + 0.012), (p.x - sx * w_in, p.y - 0.028, p.z - 0.022),
                ]
                trough_rings.append([bm.verts.new(pt) for pt in prof_pts])
            n_p = len(trough_rings[0])
            for i in range(len(trough_rings) - 1):
                a, b = trough_rings[i], trough_rings[i + 1]
                for k in range(n_p):
                    kn = (k + 1) % n_p; bm.faces.new((a[k], a[kn], b[kn], b[k]))
            bm.faces.new(trough_rings[0][::-1]); bm.faces.new(trough_rings[-1])
    return link_bm("headlight_reflector_bowls", bm, smooth=True)


def build_headlight_drl_blade(spine: list[mathutils.Vector], side_sign: float) -> bpy.types.Object | None:
    """Build a continuous sleek contoured warm-ivory LED DRL blade seated in the reflector trough."""
    if len(spine) < 3:
        return None
    bm = bmesh.new()
    rings = []
    n_s = len(spine)
    for idx, p in enumerate(spine):
        t = idx / float(n_s - 1)
        taper = 0.72 + 0.28 * math.sin(math.pi * max(0.08, min(0.92, t)))
        w = 0.0145 * taper
        h = 0.0085 * taper
        # Slightly proud along forward/outward diagonal so blade reads crisp from 3/4 and front angles.
        ox, oy, oz = side_sign * 0.004, 0.007, 0.004
        pts = [
            (p.x + ox - side_sign * w, p.y + oy, p.z + oz - h * 0.45),
            (p.x + ox - side_sign * w * 0.4, p.y + oy + 0.005, p.z + oz + h),
            (p.x + ox + side_sign * w, p.y + oy + 0.002, p.z + oz + h * 0.55),
            (p.x + ox + side_sign * w * 0.55, p.y + oy - 0.007, p.z + oz - h * 0.8),
        ]
        rings.append([bm.verts.new(pt) for pt in pts])
    for i in range(n_s - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((a[k], a[kn], b[kn], b[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    return link_bm(f"drl_blade_{'r' if side_sign > 0 else 'l'}", bm, smooth=True)


def build_contoured_wheel_well_liner(
    name: str, side_sign: float, cy: float, cz: float, is_front: bool, x_in: float = 0.54, segs: int = 20
) -> bpy.types.Object:
    bm, ang_start, ang_end = bmesh.new(), math.radians(-24.0), math.radians(204.0)
    ring_in, ring_out = [], []
    for i in range(segs + 1):
        a = ang_start + (ang_end - ang_start) * (i / float(segs))
        s = max(0.0, math.sin(a))
        r_out, x_out, r_in = (0.386 - 0.008 * s, side_sign * (0.892 + 0.046 * (s ** 0.80)), 0.398 - 0.008 * s) if is_front else (0.396 + 0.044 * (s ** 1.30), side_sign * (0.892 + 0.040 * (s ** 0.80)), 0.412 + 0.044 * (s ** 1.30))
        ring_in.append(bm.verts.new((side_sign * x_in, cy + math.cos(a) * r_in, max(0.19, cz + math.sin(a) * r_in))))
        ring_out.append(bm.verts.new((x_out, cy + math.cos(a) * r_out, max(0.19, cz + math.sin(a) * r_out))))
    for i in range(segs):
        bm.faces.new((ring_in[i], ring_out[i], ring_out[i + 1], ring_in[i + 1]))
    hub_in = bm.verts.new((side_sign * x_in, cy, 0.19))
    for i in range(segs):
        bm.faces.new((hub_in, ring_in[i], ring_in[i + 1]))
    for end_idx in (0, segs):
        v_in, v_out = ring_in[end_idx], ring_out[end_idx]
        if v_in.co.z > 0.195 or v_out.co.z > 0.195:
            bm.faces.new((bm.verts.new((v_in.co.x, v_in.co.y, 0.19)), bm.verts.new((v_out.co.x, v_out.co.y, 0.19)), v_out, v_in))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    dups = [g for g in bmesh.ops.duplicate(bm, geom=list(bm.faces))["geom"] if isinstance(g, bmesh.types.BMFace)]
    bmesh.ops.reverse_faces(bm, faces=dups)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    obj = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(obj)
    for p in obj.data.polygons: p.use_smooth = False
    obj.data.update()
    return obj


def build_rear_diffuser_and_header_seams() -> bpy.types.Object:
    bm = bmesh.new()
    _add_beveled_box(bm, (0.0, -2.078, 0.358), (1.36, 0.056, 0.206), bevel_width=0.012, segments=2)
    _add_beveled_box(bm, (0.0, -2.115, 0.448), (1.28, 0.048, 0.022), bevel_width=0.005, segments=1)
    for cx in (-0.48, -0.24, 0.24, 0.48):
        _add_tapered_diffuser_strake(bm, cx)
    return link_bm("rear_diffuser_and_header_seams", bm, smooth=False)


def smooth_car_body_normals(obj: bpy.types.Object, hipoly_ref: bpy.types.Object | None = None) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(obj.data)
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) != 2:
            e.smooth = True
            continue
        ang_deg = math.degrees(e.link_faces[0].normal.angle(e.link_faces[1].normal, 0.0))
        mid = (e.verts[0].co + e.verts[1].co) * 0.5
        if abs(mid.x) < 0.34 and mid.y < -2.14 and 0.50 < mid.z < 0.72:
            limit_deg = 26.0
        elif mid.y < -1.96 and 0.40 < mid.z < 0.94:
            limit_deg = 30.0
        elif mid.y < -0.80 and abs(mid.x) > 0.60 and 0.65 < mid.z < 1.10:
            limit_deg = 32.0
        else:
            limit_deg = 42.0
        e.smooth = ang_deg < limit_deg
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.object.mode_set(mode="OBJECT")
    es = obj.modifiers.new(name="CrispCreases", type="EDGE_SPLIT")
    es.use_edge_angle = False
    es.use_edge_sharp = True
    bpy.ops.object.modifier_apply(modifier=es.name)
    apply_bevel_and_weighted_normals(obj, width=0.0, weight=95)
    if hipoly_ref is not None:
        # Transfer butter-smooth pre-decimation 80k Ferrari normals onto interior smooth vertices.
        bm_vg = bmesh.new(); bm_vg.from_mesh(obj.data); bm_vg.edges.ensure_lookup_table()
        boundary_vi = {v.index for e in bm_vg.edges if e.is_boundary for v in e.verts}
        interior_vi = [v.index for v in bm_vg.verts if v.index not in boundary_vi]
        bm_vg.free()
        vg = obj.vertex_groups.new(name="smooth_interior")
        if interior_vi:
            vg.add(interior_vi, 1.0, "REPLACE")
        dt = obj.modifiers.new(name="HipolyNormals", type="DATA_TRANSFER")
        dt.object, dt.vertex_group = hipoly_ref, vg.name
        dt.use_loop_data, dt.data_types_loops = True, {"CUSTOM_NORMAL"}
        dt.loop_mapping, dt.mix_mode, dt.mix_factor = "POLYINTERP_NEAREST", "REPLACE", 1.0
        bpy.ops.object.modifier_apply(modifier=dt.name)
        vg_rem = obj.vertex_groups.get("smooth_interior")
        if vg_rem is not None:
            obj.vertex_groups.remove(vg_rem)
        obj.data.update()


def build_dual_exhaust_tips() -> bpy.types.Object:
    bm = bmesh.new()
    segs, y_rear, y_front, z_c, r_out, r_in = 18, -2.248, -2.115, 0.398, 0.032, 0.024
    for cx in (-0.056, 0.056):
        ro_b, ro_f, ri_b, ri_f = [], [], [], []
        for i in range(segs):
            a = 2.0 * math.pi * (i / float(segs))
            ca, sa = math.cos(a), math.sin(a)
            ro_b.append(bm.verts.new((cx + ca * r_out, y_rear, z_c + sa * r_out)))
            ro_f.append(bm.verts.new((cx + ca * r_out, y_front, z_c + sa * r_out)))
            ri_b.append(bm.verts.new((cx + ca * r_in, y_rear + 0.005, z_c + sa * r_in)))
            ri_f.append(bm.verts.new((cx + ca * r_in, y_front, z_c + sa * r_in)))
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((ro_b[i], ro_b[j], ro_f[j], ro_f[i]))
            bm.faces.new((ri_f[i], ri_f[j], ri_b[j], ri_b[i]))
            bm.faces.new((ro_b[i], ri_b[i], ri_b[j], ro_b[j]))
        bm.faces.new(ri_f[::-1])
    return link_bm("dual_exhaust_tips", bm, smooth=True)
