"""Reusable geometry & architectural detail builders for stash_house.glb."""

from __future__ import annotations

import math
import bmesh
import bpy
import mathutils

HALF_X, HALF_Y, WALL_T = 2.30, 2.50, 0.24
IN_X, IN_Y = HALF_X - WALL_T, HALF_Y - WALL_T
FLOOR_Z, CEIL_Z, ROOF_TOP_Z, PARAPET_Z = 0.03, 2.86, 2.98, 3.15
DOOR_HY, DOOR_H = 0.70, 2.25

# South (-Y Blender / +Z glTF), centered North (+Y), and hero East (+X) window bounds.
WIN_S_X0, WIN_S_X1 = -0.725, 0.225
WIN_N_X0, WIN_N_X1 = -0.475, 0.475
WIN_Z0, WIN_Z1 = 1.18, 2.03
WIN_E_Y0, WIN_E_Y1 = 1.05, 1.98
WIN_E_Z0, WIN_E_Z1 = 1.05, 1.95

LAMP_XY, LAMP_RIM_Z, LAMP_BULB_RADIUS = (1.58, -0.58), 1.96, 0.068

# Atlas UV regions: (u0, v0, uw, vh, uv_scale).
TRIM_REGIONS = {
    "concrete": (0.00, 0.50, 0.50, 0.50, 0.45),
    "steel": (0.50, 0.50, 0.50, 0.50, 0.55),
    "coral": (0.00, 0.00, 0.50, 0.50, 0.45),
    "teal": (0.50, 0.00, 0.25, 0.50, 0.45),
    "slate": (0.75, 0.00, 0.15, 0.50, 0.45),
    "ivory": (0.90, 0.00, 0.10, 0.50, 0.90),
}


def new_mesh_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, smooth: bool = False, recalc: bool = True) -> bpy.types.Object:
    if recalc:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    obj.data.update()
    return obj


def bmesh_bev_box(
    bm: bmesh.types.BMesh, center: tuple[float, float, float], size: tuple[float, float, float],
    bevel_width: float = 0.012, rot: mathutils.Matrix | None = None,
) -> list[bmesh.types.BMFace]:
    xf = mathutils.Matrix.Translation(center) @ (rot if rot is not None else mathutils.Matrix.Identity(4))
    existing = set(bm.faces)
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xf @ mathutils.Matrix.Diagonal((*size, 1.0)))
    vset = set(res["verts"])
    edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
    if bevel_width > 0.0 and edges:
        bmesh.ops.bevel(bm, geom=edges, offset=min(bevel_width, min(size) * 0.42), segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
    faces = [f for f in bm.faces if f not in existing]
    for f in faces:
        f.material_index = 0
        f.smooth = False
    return faces


def assign_trim_uv(bm: bmesh.types.BMesh, faces: list[bmesh.types.BMFace], region: str) -> None:
    u0, v0, uw, vh, sc = TRIM_REGIONS[region]
    uv = bm.loops.layers.uv.verify()
    pad, span = 0.04, 0.92
    for f in faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for loop in f.loops:
            co = loop.vert.co
            su, sv = (co.y * sc, co.z * sc) if nx >= ny and nx >= nz else ((co.x * sc, co.z * sc) if ny >= nz else (co.x * sc, co.y * sc))
            loop[uv].uv = (u0 + (pad + (su % 1.0) * span) * uw, v0 + (pad + (sv % 1.0) * span) * vh)


def add_trim_box(bm: bmesh.types.BMesh, center, size, region: str, bevel: float = 0.010, rot=None) -> None:
    assign_trim_uv(bm, bmesh_bev_box(bm, center, size, bevel, rot), region)


def add_trim_cyl(bm: bmesh.types.BMesh, center, r: float, depth: float, segs: int, region: str) -> None:
    existing = set(bm.faces)
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r,
        depth=depth, matrix=mathutils.Matrix.Translation(center),
    )
    faces = [f for f in bm.faces if f not in existing]
    for f in faces:
        f.material_index = 0
        f.smooth = False
    assign_trim_uv(bm, faces, region)


def add_window_frame_y(bm: bmesh.types.BMesh, y_c: float, x0: float, x1: float, z0: float, z1: float, out_sign: float) -> None:
    """Recessed steel window sill, head, jambs, and cross mullions on a Y-facing wall."""
    cx, cz, w, h = 0.5 * (x0 + x1), 0.5 * (z0 + z1), x1 - x0, z1 - z0
    parts = (
        ((cx, y_c + out_sign * 0.025, z0 - 0.025), (w + 0.18, WALL_T + 0.09, 0.055), 0.010),
        ((cx, y_c, z1 - 0.02), (w + 0.04, WALL_T + 0.03, 0.042), 0.006),
        ((x0 + 0.02, y_c, cz), (0.042, WALL_T + 0.03, h), 0.006),
        ((x1 - 0.02, y_c, cz), (0.042, WALL_T + 0.03, h), 0.006),
        ((cx, y_c, cz), (0.026, 0.042, h - 0.04), 0.004),
        ((cx, y_c, cz), (w - 0.04, 0.042, 0.026), 0.004),
    )
    for c, s, b in parts:
        add_trim_box(bm, c, s, "steel", b)


def add_window_frame_x(bm: bmesh.types.BMesh, x_c: float, y0: float, y1: float, z0: float, z1: float, out_sign: float) -> None:
    """Recessed steel window sill, head, jambs, and cross mullions on an X-facing wall."""
    cy, cz, w, h = 0.5 * (y0 + y1), 0.5 * (z0 + z1), y1 - y0, z1 - z0
    parts = (
        ((x_c + out_sign * 0.025, cy, z0 - 0.025), (WALL_T + 0.09, w + 0.18, 0.055), 0.010),
        ((x_c, cy, z1 - 0.02), (WALL_T + 0.03, w + 0.04, 0.042), 0.006),
        ((x_c, y0 + 0.02, cz), (WALL_T + 0.03, 0.042, h), 0.006),
        ((x_c, y1 - 0.02, cz), (WALL_T + 0.03, 0.042, h), 0.006),
        ((x_c, cy, cz), (0.042, 0.026, h - 0.04), 0.004),
        ((x_c, cy, cz), (0.042, w - 0.04, 0.026), 0.004),
    )
    for c, s, b in parts:
        add_trim_box(bm, c, s, "steel", b)


def add_facade_art_deco(bm: bmesh.types.BMesh) -> None:
    pier_l, pz, ph = HALF_Y - DOOR_HY, 0.16, 0.32
    items = [
        ((-HALF_X - 0.015, 0.0, pz), (0.030, HALF_Y * 2.0 + 0.06, ph), "concrete", 0.008),
        ((0.0, HALF_Y + 0.022, pz), (HALF_X * 2.0 + 0.05, 0.044, ph), "concrete", 0.008),
        ((0.0, -HALF_Y - 0.022, pz), (HALF_X * 2.0 + 0.05, 0.044, ph), "concrete", 0.008),
        ((HALF_X + 0.022, DOOR_HY + pier_l * 0.5, pz), (0.044, pier_l + 0.04, ph), "concrete", 0.008),
        ((HALF_X + 0.022, -DOOR_HY - pier_l * 0.5, pz), (0.044, pier_l + 0.04, ph), "concrete", 0.008),
        ((-HALF_X - 0.008, 0.0, 0.63), (0.016, HALF_Y * 2.0 + 0.02, 0.62), "coral", 0.004),
        ((0.0, HALF_Y + 0.010, 0.63), (HALF_X * 2.0 + 0.02, 0.020, 0.62), "coral", 0.004),
        ((0.0, -HALF_Y - 0.010, 0.63), (HALF_X * 2.0 + 0.02, 0.020, 0.62), "coral", 0.004),
        ((HALF_X + 0.010, DOOR_HY + pier_l * 0.5, 0.63), (0.020, pier_l + 0.01, 0.62), "coral", 0.004),
        ((HALF_X + 0.010, -DOOR_HY - pier_l * 0.5, 0.63), (0.020, pier_l + 0.01, 0.62), "coral", 0.004),
        ((-HALF_X + 0.085, 0.0, PARAPET_Z - 0.01), (0.23, HALF_Y * 2.0 + 0.06, 0.045), "concrete", 0.008),
        ((HALF_X - 0.09, 0.0, PARAPET_Z - 0.01), (0.26, HALF_Y * 2.0 + 0.08, 0.045), "concrete", 0.008),
        ((0.0, HALF_Y - 0.09, PARAPET_Z - 0.01), (HALF_X * 2.0 + 0.04, 0.26, 0.045), "concrete", 0.008),
        ((0.0, -HALF_Y + 0.09, PARAPET_Z - 0.01), (HALF_X * 2.0 + 0.04, 0.26, 0.045), "concrete", 0.008),
        ((HALF_X - 0.11, 0.0, 3.33), (0.26, 3.16, 0.045), "concrete", 0.008),
        ((HALF_X + 0.02, 0.0, 3.27), (0.045, 3.02, 0.045), "coral", 0.006),
        ((HALF_X - 0.12, 0.0, 3.512), (0.28, 1.62, 0.042), "concrete", 0.008),
        ((HALF_X + 0.02, 0.0, 3.455), (0.045, 1.44, 0.042), "teal", 0.006),
        ((HALF_X + 0.075, 0.0, 3.30), (0.095, 0.115, 0.56), "steel", 0.009),
        ((HALF_X + 0.055, -0.145, 3.28), (0.072, 0.076, 0.48), "teal", 0.008),
        ((HALF_X + 0.055, 0.145, 3.28), (0.072, 0.076, 0.48), "teal", 0.008),
        ((HALF_X + 0.045, -0.265, 3.24), (0.058, 0.058, 0.36), "coral", 0.007),
        ((HALF_X + 0.045, 0.265, 3.24), (0.058, 0.058, 0.36), "coral", 0.007),
        ((-HALF_X - 0.010, 0.0, 2.25), (0.020, 2.26, 0.05), "concrete", 0.004),
        ((-HALF_X - 0.010, 0.0, 1.07), (0.020, 2.26, 0.05), "teal", 0.004),
        ((0.0, HALF_Y + 0.015, 2.25), (2.76, 0.030, 0.05), "concrete", 0.004),
        ((0.0, HALF_Y + 0.015, 1.07), (2.76, 0.030, 0.05), "teal", 0.004),
    ]
    items += [((-HALF_X - 0.010, y_r, 1.66), (0.020, 0.06, 1.24), "concrete", 0.004) for y_r in (-1.10, 1.10)]
    items += [((x_r, HALF_Y + 0.015, 1.66), (0.06, 0.030, 1.24), "concrete", 0.004) for x_r in (-1.35, 1.35)]
    bb_h, bb_t, bb_z = 0.11, 0.022, FLOOR_Z + 0.055
    bb_e_start = DOOR_HY + 0.018
    bb_e_len = IN_Y - bb_e_start
    items += [
        ((-IN_X + bb_t * 0.5, 0.0, bb_z), (bb_t, IN_Y * 2.0, bb_h), "concrete", 0.004),
        ((0.0, IN_Y - bb_t * 0.5, bb_z), ((IN_X - bb_t) * 2.0, bb_t, bb_h), "concrete", 0.004),
        ((0.0, -IN_Y + bb_t * 0.5, bb_z), ((IN_X - bb_t) * 2.0, bb_t, bb_h), "concrete", 0.004),
        ((IN_X - bb_t * 0.5, bb_e_start + bb_e_len * 0.5, bb_z), (bb_t, bb_e_len, bb_h), "concrete", 0.004),
        ((IN_X - bb_t * 0.5, -bb_e_start - bb_e_len * 0.5, bb_z), (bb_t, bb_e_len, bb_h), "concrete", 0.004),
    ]
    for c, s, r, b in items:
        add_trim_box(bm, c, s, r, b)
    for sy_s in (-1.0, 1.0):
        c_rot = mathutils.Matrix.Rotation(math.radians(-18.0 * sy_s), 4, "X")
        add_trim_box(bm, (HALF_X + 0.040, sy_s * 0.48, 3.35), (0.036, 0.36, 0.038), "coral", 0.005, rot=c_rot)
        add_trim_box(bm, (HALF_X + 0.044, sy_s * 0.44, 3.40), (0.036, 0.28, 0.032), "teal", 0.004, rot=c_rot)
        add_trim_box(bm, (HALF_X + 0.028, sy_s * 1.48, 3.26), (0.052, 0.070, 0.14), "coral", 0.006)
        add_trim_box(bm, (HALF_X + 0.022, sy_s * 1.56, 3.20), (0.046, 0.055, 0.10), "teal", 0.005)

    bands = (
        (2.48, 0.055, 0.032, 0.055, "teal"), (2.66, 0.14, 0.028, 0.062, "coral"),
        (2.86, 0.065, 0.032, 0.058, "teal"), (3.01, 0.055, 0.028, 0.052, "coral"),
    )
    for z_b, h_b, px, py, reg in bands:
        add_trim_box(bm, (-HALF_X - px * 0.5, 0.0, z_b), (px, HALF_Y * 2.0 + py * 1.4, h_b), reg, 0.006)
        add_trim_box(bm, (HALF_X + py * 0.45, 0.0, z_b), (py, HALF_Y * 2.0 + py * 1.4, h_b), reg, 0.006)
        for sy_s in (-1.0, 1.0):
            add_trim_box(bm, (0.0, sy_s * (HALF_Y + py * 0.45), z_b), (HALF_X * 2.0 + 0.04, py, h_b), reg, 0.006)

    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            p_w = 0.18 if sx < 0 else 0.24
            f_x = 0.012 if sx < 0 else 0.045
            f_w = 0.048 if sx < 0 else 0.090
            add_trim_box(bm, (sx * (HALF_X - 0.06), sy * (HALF_Y + 0.01), 1.57), (p_w, 0.22, 2.50), "concrete", 0.012)
            add_trim_box(bm, (sx * (HALF_X + f_x), sy * (HALF_Y - 0.14), 1.57), (f_w, 0.24, 2.46), "concrete", 0.008)
            add_trim_box(bm, (sx * (HALF_X - 0.14), sy * (HALF_Y + 0.045), 1.57), (0.24, 0.090, 2.46), "concrete", 0.008)
            for off, reg in ((-0.16, "teal"), (-0.08, "coral"), (0.00, "teal")):
                add_trim_box(bm, (sx * (HALF_X + off), sy * (HALF_Y + 0.098), 1.57), (0.042, 0.030, 2.28), reg, 0.005)
                if sx > 0:
                    add_trim_box(bm, (HALF_X + 0.098, sy * (HALF_Y + off), 1.57), (0.030, 0.042, 2.28), reg, 0.005)
            add_trim_box(bm, (sx * (HALF_X - 0.09), sy * (HALF_Y + 0.025), 2.92), (0.24 if sx < 0 else 0.30, 0.28, 0.14), "concrete", 0.010)
            add_trim_box(bm, (sx * (HALF_X - 0.11), sy * (HALF_Y - 0.18), 3.25), (0.24, 0.42, 0.04), "concrete", 0.008)
            add_trim_box(bm, (sx * (HALF_X - 0.11), sy * (HALF_Y - 0.18), 3.20), (0.24, 0.40, 0.035), "teal", 0.005)
            add_trim_box(bm, (sx * (HALF_X - 0.18), sy * (HALF_Y + 0.04), 3.01), (0.14, 0.09, 0.09), "steel", 0.006)


def add_west_utilities(bm: bmesh.types.BMesh) -> None:
    """Rear (-X) steel breaker box, conduit runs, and louvered exhaust vent (stays <= -2.400 m)."""
    wx, bx_y, bx_z = -HALF_X, -0.38, 1.48
    # Horizontal standoff mounting rails, beveled enclosure, recessed gasket, and overhanging door.
    for rz in (1.24, 1.72):
        add_trim_box(bm, (wx - 0.010, bx_y, rz), (0.022, 0.48, 0.036), "slate", 0.004)
    add_trim_box(bm, (wx - 0.048, bx_y, bx_z), (0.082, 0.46, 0.62), "steel", 0.011)
    add_trim_box(bm, (wx - 0.085, bx_y, bx_z), (0.016, 0.425, 0.575), "slate", 0.003)
    add_trim_box(bm, (wx - 0.092, bx_y, bx_z), (0.014, 0.405, 0.555), "steel", 0.005)
    hood_rot = mathutils.Matrix.Rotation(math.radians(-8.0), 4, "Y")
    add_trim_box(bm, (wx - 0.050, bx_y, bx_z + 0.318), (0.096, 0.485, 0.022), "steel", 0.004, rot=hood_rot)
    # Hinges (+Y edge), latch + handle (-Y edge), lower louver slots, and spec plate.
    for hz in (1.32, 1.64):
        add_trim_cyl(bm, (wx - 0.090, bx_y + 0.205, hz), 0.010, 0.055, 10, "slate")
    add_trim_box(bm, (wx - 0.096, bx_y - 0.155, bx_z), (0.010, 0.046, 0.092), "slate", 0.002)
    add_trim_box(bm, (wx - 0.100, bx_y - 0.155, bx_z), (0.008, 0.016, 0.068), "steel", 0.002)
    for lz in (1.29, 1.33, 1.37):
        add_trim_box(bm, (wx - 0.098, bx_y, lz), (0.008, 0.24, 0.016), "slate", 0.002)
    add_trim_box(bm, (wx - 0.098, bx_y, 1.66), (0.006, 0.11, 0.046), "slate", 0.002)
    # Main vertical electrical conduit pipe dropping into concrete plinth + upper riser + ground pipe.
    c_x, c_y, r_y = wx - 0.056, bx_y - 0.06, bx_y + 0.07
    add_trim_cyl(bm, (c_x, c_y, 1.165), 0.024, 0.036, 12, "slate")
    add_trim_cyl(bm, (c_x, c_y, 0.65), 0.016, 1.04, 12, "steel")
    add_trim_box(bm, (wx - 0.042, c_y, 0.14), (0.068, 0.054, 0.072), "slate", 0.006)
    add_trim_cyl(bm, (c_x, c_y, 0.075), 0.016, 0.11, 10, "steel")
    add_trim_box(bm, (wx - 0.036, c_y, 0.028), (0.064, 0.062, 0.034), "slate", 0.004)
    for cz in (0.44, 0.74, 1.00):
        add_trim_box(bm, (wx - 0.034, c_y, cz), (0.058, 0.048, 0.024), "slate", 0.003)
    add_trim_cyl(bm, (c_x, r_y, 1.80), 0.020, 0.032, 10, "slate")
    add_trim_cyl(bm, (c_x, r_y, 2.085), 0.013, 0.59, 10, "steel")
    add_trim_box(bm, (wx - 0.038, r_y, 2.09), (0.052, 0.044, 0.022), "slate", 0.003)
    add_trim_box(bm, (wx - 0.038, r_y, 2.39), (0.066, 0.078, 0.062), "slate", 0.006)
    add_trim_cyl(bm, (c_x, r_y, 0.75), 0.011, 0.86, 10, "steel")
    add_trim_box(bm, (wx - 0.036, r_y, 0.335), (0.058, 0.046, 0.032), "slate", 0.004)
    # Louvered steel exhaust vent on West (+Y) side of recessed panel.
    vy, vz = 0.46, 1.70
    add_trim_box(bm, (wx - 0.010, vy, vz), (0.020, 0.62, 0.46), "slate", 0.003)
    for dz in (-0.24, 0.24):
        add_trim_box(bm, (wx - 0.032, vy, vz + dz), (0.064, 0.70, 0.042), "steel", 0.006)
    for dy in (-0.325, 0.325):
        add_trim_box(bm, (wx - 0.032, vy + dy, vz), (0.064, 0.048, 0.50), "steel", 0.006)
    vhood_rot = mathutils.Matrix.Rotation(math.radians(-10.0), 4, "Y")
    add_trim_box(bm, (wx - 0.045, vy, vz + 0.258), (0.088, 0.72, 0.022), "steel", 0.004, rot=vhood_rot)
    add_trim_box(bm, (wx - 0.026, vy, vz), (0.020, 0.024, 0.44), "steel", 0.003)
    slat_rot = mathutils.Matrix.Rotation(math.radians(-28.0), 4, "Y")
    for k in range(7):
        add_trim_box(bm, (wx - 0.038, vy, 1.51 + k * 0.060), (0.056, 0.60, 0.012), "steel", 0.002, rot=slat_rot)
    for dy in (-0.325, 0.325):
        for dz in (-0.235, 0.235):
            add_trim_box(bm, (wx - 0.066, vy + dy, vz + dz), (0.010, 0.018, 0.018), "slate", 0.002)


def add_canopy_and_rooftop(bm: bmesh.types.BMesh) -> None:
    add_trim_box(bm, (HALF_X + 0.235, 0.0, 2.39), (0.470, 1.88, 0.075), "steel", 0.010)
    add_trim_box(bm, (HALF_X + 0.470, 0.0, 2.395), (0.020, 1.84, 0.024), "teal", 0.004)
    strut_rot = mathutils.Matrix.Rotation(math.radians(52.0), 4, "Y")
    for sy in (-0.82, 0.82):
        add_trim_box(bm, (HALF_X + 0.02, sy, 2.02), (0.04, 0.08, 0.12), "steel", 0.005)
        add_trim_box(bm, (HALF_X + 0.21, sy, 2.20), (0.034, 0.034, 0.54), "steel", 0.005, rot=strut_rot)

    hx, hy, rz = -0.82, 0.82, ROOF_TOP_Z
    for sy in (-0.34, 0.34):
        add_trim_box(bm, (hx, hy + sy, rz + 0.015), (1.10, 0.08, 0.03), "slate", 0.004)
    add_trim_box(bm, (hx, hy, rz + 0.255), (1.15, 0.85, 0.45), "steel", 0.016)
    add_trim_cyl(bm, (hx - 0.18, hy, rz + 0.515), 0.29, 0.07, 16, "slate")
    add_trim_cyl(bm, (hx - 0.18, hy, rz + 0.535), 0.22, 0.05, 16, "steel")
    add_trim_box(bm, (hx - 0.18, hy, rz + 0.55), (0.48, 0.032, 0.02), "slate", 0.003)
    add_trim_box(bm, (hx - 0.18, hy, rz + 0.55), (0.032, 0.48, 0.02), "slate", 0.003)
    for k in range(5):
        add_trim_box(bm, (hx + 0.580, hy + 0.08, rz + 0.11 + k * 0.070), (0.018, 0.58, 0.026), "slate", 0.003)
    for k in range(4):
        add_trim_box(bm, (hx + 0.18, hy - 0.432, rz + 0.12 + k * 0.082), (0.58, 0.018, 0.026), "slate", 0.003)
    pipes = (
        ((-0.10, 0.82, rz + 0.06), (0.68, 0.055, 0.055), "steel", 0.008),
        ((0.24, 0.22, rz + 0.06), (0.055, 1.24, 0.055), "steel", 0.008),
        ((0.24, -0.40, rz + 0.03), (0.09, 0.09, 0.06), "slate", 0.006),
        ((0.24, 0.50, rz + 0.025), (0.12, 0.05, 0.05), "slate", 0.004),
    )
    for c, s, r, b in pipes:
        add_trim_box(bm, c, s, r, b)
    add_trim_cyl(bm, (0.78, -0.85, rz + 0.10), 0.13, 0.20, 12, "slate")
    add_trim_cyl(bm, (0.78, -0.85, rz + 0.21), 0.18, 0.04, 12, "steel")


def add_interior_pendant_shade(bm: bmesh.types.BMesh, xy: tuple[float, float], rim_z: float, ceil_z: float) -> tuple[float, float, float]:
    """Open-bottom enamel industrial pendant shade + vertical cord + ceiling rosette."""
    px, py = xy
    segs = 24
    profile = (
        (0.032, 0.215), (0.070, 0.188), (0.142, 0.114), (0.186, 0.032),
        (0.198, 0.002), (0.210, 0.000), (0.212, 0.016), (0.194, 0.038),
        (0.152, 0.124), (0.080, 0.198), (0.044, 0.220), (0.040, 0.244),
    )
    rings = [
        [bm.verts.new((px + math.cos(2.0 * math.pi * i / segs) * r, py + math.sin(2.0 * math.pi * i / segs) * r, rim_z + dz)) for i in range(segs)]
        for r, dz in profile
    ]
    inner_faces, outer_faces = [], []
    for k in range(len(rings)):
        r0, r1 = rings[k], rings[(k + 1) % len(rings)]
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.material_index = 0
            f.smooth = True
            (inner_faces if k < 4 else outer_faces).append(f)
    bmesh.ops.recalc_face_normals(bm, faces=inner_faces + outer_faces)
    assign_trim_uv(bm, inner_faces, "ivory")
    assign_trim_uv(bm, outer_faces, "slate")

    add_trim_cyl(bm, (px, py, rim_z + 0.258), 0.036, 0.056, 16, "steel")
    add_trim_cyl(bm, (px, py, rim_z + 0.296), 0.018, 0.028, 12, "steel")
    add_trim_cyl(bm, (px, py, rim_z + 0.155), 0.028, 0.088, 14, "steel")
    cord_bottom, cord_top = rim_z + 0.305, ceil_z - 0.030
    add_trim_cyl(bm, (px, py, 0.5 * (cord_bottom + cord_top)), 0.010, cord_top - cord_bottom, 10, "slate")
    add_trim_cyl(bm, (px, py, ceil_z - 0.018), 0.068, 0.036, 18, "steel")
    return (px, py, rim_z + 0.054)


def add_interior_ammo_rack(bm: bmesh.types.BMesh) -> None:
    """Steel corner shelving unit & ammo cans in the north-west interior corner."""
    x0, x1, y0, y1, z_top = -2.01, -0.97, 1.78, 2.21, 1.82
    cx, cy, w, d, h = 0.5 * (x0 + x1), 0.5 * (y0 + y1), x1 - x0, y1 - y0, z_top - FLOOR_Z
    for px in (x0 + 0.02, x1 - 0.02):
        for py in (y0 + 0.02, y1 - 0.02):
            add_trim_box(bm, (px, py, FLOOR_Z + h * 0.5), (0.042, 0.042, h), "steel", 0.005)
            add_trim_box(bm, (px, py, FLOOR_Z + 0.010), (0.072, 0.072, 0.020), "slate", 0.003)
    for sz in (0.14, 0.68, 1.22, 1.74):
        add_trim_box(bm, (cx, cy, sz), (w, d, 0.030), "steel", 0.005)
        add_trim_box(bm, (cx, y1 - 0.012, sz + 0.034), (w - 0.04, 0.016, 0.042), "slate", 0.003)
    brace_rot = mathutils.Matrix.Rotation(math.radians(38.0), 4, "Y")
    add_trim_box(bm, (cx, y1 - 0.008, 0.94), (0.024, 0.014, 1.38), "slate", 0.003, rot=brace_rot)
    add_trim_box(bm, (cx, y1 - 0.008, 0.94), (0.024, 0.014, 1.38), "slate", 0.003, rot=brace_rot.inverted())
    shelf_props = (
        ((-1.74, 1.98, 0.805), (0.34, 0.24, 0.22), "teal", 0.007),
        ((-1.32, 1.99, 0.785), (0.28, 0.20, 0.18), "slate", 0.006),
        ((-1.62, 1.98, 1.335), (0.44, 0.26, 0.20), "coral", 0.007),
        ((-1.18, 1.98, 1.315), (0.24, 0.18, 0.16), "teal", 0.005),
        ((-1.50, 1.99, 0.315), (0.58, 0.30, 0.32), "slate", 0.009),
        ((-1.80, 1.99, 1.835), (0.26, 0.22, 0.16), "slate", 0.005),
    )
    for (cx, cy, cz), (sx, sy, sz), reg, bev in shelf_props:
        z_bot = cz - sz * 0.5
        lid_h, gasket_h = min(0.036, sz * 0.22), 0.008
        body_h = sz - lid_h - gasket_h
        body_cz = z_bot + body_h * 0.5
        gasket_cz = z_bot + body_h + gasket_h * 0.5
        lid_cz = z_bot + body_h + gasket_h + lid_h * 0.5
        lid_top = z_bot + sz
        # Lower crate body, dark gasket reveal, and overhanging chamfered lid rim.
        add_trim_box(bm, (cx, cy, body_cz), (sx, sy, body_h), reg, bev)
        add_trim_box(bm, (cx, cy, gasket_cz), (sx - 0.008, sy - 0.008, gasket_h), "slate", 0.002)
        add_trim_box(bm, (cx, cy, lid_cz), (sx + 0.016, sy + 0.016, lid_h), reg, max(bev, 0.007))
        # Recessed lid inner lip + steel top bail handle on upright lugs.
        add_trim_box(bm, (cx, cy, lid_top + 0.004), (sx - 0.036, sy - 0.036, 0.008), reg, 0.003)
        bar_w = min(0.14, sx * 0.44)
        for hx_s in (-1.0, 1.0):
            add_trim_box(bm, (cx + hx_s * bar_w * 0.42, cy, lid_top + 0.016), (0.016, 0.022, 0.018), "steel", 0.003)
        add_trim_box(bm, (cx, cy, lid_top + 0.024), (bar_w, 0.018, 0.012), "steel", 0.003)
        # Twin front (-Y) latch clasps straddling the lid seam + keeper plates.
        fy = cy - sy * 0.5
        for lx_s in (-1.0, 1.0):
            lx = cx + lx_s * min(0.13, sx * 0.28)
            add_trim_box(bm, (lx, fy - 0.010, gasket_cz + 0.002), (0.026, 0.014, 0.048), "steel", 0.003)
            add_trim_box(bm, (lx, fy - 0.014, gasket_cz - 0.024), (0.030, 0.012, 0.012), "slate", 0.002)
        # East (+X) steel end carry handle visible through the hero East window.
        ex = cx + sx * 0.5
        add_trim_box(bm, (ex + 0.008, cy, body_cz + body_h * 0.14), (0.012, min(0.11, sy * 0.48), 0.018), "steel", 0.003)
        for hy_s in (-1.0, 1.0):
            add_trim_box(bm, (ex + 0.005, cy + hy_s * min(0.046, sy * 0.20), body_cz + body_h * 0.14), (0.010, 0.014, 0.022), "slate", 0.002)
