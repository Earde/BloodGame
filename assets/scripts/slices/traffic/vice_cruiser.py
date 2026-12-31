"""Blender 5.3 builder for 1980s Vice classic touring cruiser (vice_cruiser.glb + _lod1.glb)."""
from __future__ import annotations
import argparse, math, os, sys
import bmesh, bpy, mathutils, numpy as np

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.arm_materials import clamp_dielectric_srgb, clamp_nor_gl, make_arm_pbr_mat, pack_jpeg_image, soften_vcol
from lib.blender_utils import (
    REPO_ROOT, apply_bevel_and_weighted_normals, bake_ao_cavity_height_vcol, clear_scene,
    drop_unused_images, export_glb, hex_to_linear, reground_z0, tri_count, world_bounds,
)
from lib.pbr_materials import make_clearcoat_paint_mat, make_tinted_glass_mat
from lib.texture_utils import height_to_normal, hex_rgb_srgb, tileable_fbm

MAX_TRIS_LOD0, MAX_TRIS_LOD1 = 9500, 1850
WHEEL_R, WHEEL_W, WHEEL_X = 0.33, 0.23, 0.785
REAR_AXLE_Y, FRONT_AXLE_Y, ARCH_R, ARCH_CZ = -1.36, 1.36, 0.382, 0.335
UV_TILES = {
    "tire": (0.02, 0.03, 0.23, 0.47), "rim": (0.27, 0.03, 0.48, 0.47),
    "chrome": (0.52, 0.03, 0.73, 0.47), "dark": (0.77, 0.03, 0.98, 0.47),
    "grille": (0.02, 0.53, 0.23, 0.97), "headlight": (0.27, 0.53, 0.48, 0.97),
    "plate": (0.52, 0.53, 0.73, 0.72), "amber": (0.52, 0.78, 0.73, 0.97),
    "taillight": (0.77, 0.53, 0.98, 0.97),
}
_VICE_GLYPHS = {
    "V": [(0.08, 0.90, 0.50, 0.10), (0.92, 0.90, 0.50, 0.10)],
    "I": [(0.50, 0.90, 0.50, 0.10), (0.22, 0.90, 0.78, 0.90), (0.22, 0.10, 0.78, 0.10)],
    "C": [(0.86, 0.78, 0.54, 0.90), (0.54, 0.90, 0.20, 0.74), (0.20, 0.74, 0.18, 0.26), (0.18, 0.26, 0.54, 0.10), (0.54, 0.10, 0.86, 0.22)],
    "E": [(0.18, 0.10, 0.18, 0.90), (0.18, 0.90, 0.86, 0.90), (0.18, 0.50, 0.72, 0.50), (0.18, 0.10, 0.86, 0.10)],
}


def _vice_plate_rgb(h: int, w: int) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    yn, xn = yy / max(1, h), xx / max(1, w)
    col = np.broadcast_to(hex_rgb_srgb("#dce1e6"), (h, w, 3)).copy()
    col[(yn < 0.16) | (yn > 0.84)] = hex_rgb_srgb("#2e9c96")
    col[(yn < 0.05) | (yn > 0.95) | (xn < 0.03) | (xn > 0.97)] = hex_rgb_srgb("#323a44")
    dist, cx, cw, ch, gap, y0 = np.full((h, w), 1e9, np.float32), 0.12, 0.165, 0.64, 0.032, 0.18
    for ch_s in "VICE":
        for ax, ay, bx, by in _VICE_GLYPHS[ch_s]:
            px0, py0, dx, dy = cx + ax * cw, y0 + ay * ch, (bx - ax) * cw, (by - ay) * ch
            t = np.clip(((xn - px0) * dx + (yn - py0) * dy) / max(1e-6, dx * dx + dy * dy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot((xn - (px0 + t * dx)) * w, (yn - (py0 + t * dy)) * h))
        cx += cw + gap
    col[dist < max(2.2, h * 0.048)] = hex_rgb_srgb("#c83842")
    return clamp_dielectric_srgb(col)


def _set_tile_uv(faces, uv_layer, tile_key: str, axis: str = "box", flip_u: bool = False) -> None:
    u0, v0, u1, v1 = UV_TILES[tile_key]
    du, dv = u1 - u0, v1 - v0
    if not faces:
        return
    if axis == "box":
        for f in faces:
            nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
            for lp in f.loops:
                co = lp.vert.co
                a, b = (co.y, co.z) if nx >= ny and nx >= nz else ((co.x, co.z) if ny >= nz else (co.x, co.y))
                lp[uv_layer].uv = (u0 + (0.5 + 0.35 * math.sin(a * 1.9)) * du, v0 + (0.5 + 0.35 * math.sin(b * 1.9)) * dv)
        return
    ia, ib = (0, 2) if axis == "xz" else ((1, 2) if axis == "yz" else (0, 1))
    pts = [lp.vert.co for f in faces for lp in f.loops]
    amin, amax, bmin, bmax = min(p[ia] for p in pts), max(p[ia] for p in pts), min(p[ib] for p in pts), max(p[ib] for p in pts)
    da, db = max(1e-5, amax - amin), max(1e-5, bmax - bmin)
    for f in faces:
        for lp in f.loops:
            su = (lp.vert.co[ia] - amin) / da
            lp[uv_layer].uv = (u0 + ((1.0 - su) if flip_u else su) * du, v0 + ((lp.vert.co[ib] - bmin) / db) * dv)


def _add_box(bm, uv, center, size, tile: str, axis: str = "xz", bevel: float = 0.0, flip_u: bool = False) -> list:
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((*size, 1.0)))["verts"])
    if bevel > 0.0:
        edges = [e for e in {e for v in vset for e in v.link_edges} if all(v in vset for v in e.verts)]
        vset.update(bmesh.ops.bevel(bm, geom=edges, offset=min(bevel, min(size) * 0.42), segments=1, profile=0.5, affect="EDGES", clamp_overlap=True).get("verts", ()))
    faces = [f for f in {f for v in vset if v.is_valid for f in v.link_faces} if f.is_valid and all(v in vset for v in f.verts)]
    for f in faces:
        f.smooth = True
    _set_tile_uv(faces, uv, tile, axis=axis, flip_u=flip_u)
    return faces


def _add_seg(bm, uv, p0, p1, w: float, h: float, tile: str) -> None:
    v0, v1 = mathutils.Vector(p0), mathutils.Vector(p1)
    vec = v1 - v0
    rot = mathutils.Vector((0, 0, 1)).rotation_difference(vec.normalized()).to_matrix().to_4x4()
    vset = set(bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation((v0 + v1) * 0.5) @ rot @ mathutils.Matrix.Diagonal((w, h, vec.length, 1.0)))["verts"])
    faces = [f for f in {f for v in vset for f in v.link_faces} if all(v in vset for v in f.verts)]
    for f in faces:
        f.smooth = False
    _set_tile_uv(faces, uv, tile, axis="box")


def _tile_grid(c0: float, r0: float, c1: float, r1: float, sz: int):
    y0, y1, x0, x1 = int(r0 * sz), int(r1 * sz), int(c0 * sz), int(c1 * sz)
    yy, xx = np.mgrid[0:y1 - y0, 0:x1 - x0].astype(np.float32)
    return (y0, y1, x0, x1), yy / max(1, y1 - y0), xx / max(1, x1 - x0)


def _build_detail_atlas_mat() -> bpy.types.Material:
    """Single packed JPEG atlas (512px diff, 256px ARM/nor/emissive) with hard ARM occlusion."""
    ds, ms = 512, 256
    diff, arm = np.zeros((ds, ds, 3), np.float32), np.zeros((ms, ms, 3), np.float32)
    height, emis = np.zeros((ms, ms), np.float32), np.zeros((ms, ms, 3), np.float32)
    fbm_d, fbm_m = tileable_fbm(ds, ds, 8, 8, 3, 19), tileable_fbm(ms, ms, 8, 8, 2, 31)

    def _fa(sl, ao, rough, metal):
        sh = (sl[1] - sl[0], sl[3] - sl[2])
        arm[sl[0]:sl[1], sl[2]:sl[3]] = np.stack((np.broadcast_to(ao, sh), np.broadcast_to(rough, sh), np.broadcast_to(metal, sh)), -1)

    (y0, y1, x0, x1), ty, tx = _tile_grid(0.0, 0.0, 0.25, 0.5, ds)
    gr = ((tx > 0.26) & (tx < 0.74)) & ((np.sin(tx * math.tau * 6.0) > 0.74) | (np.sin(ty * math.tau * 22.0 + tx * 3.0) > 0.86))
    diff[y0:y1, x0:x1] = clamp_dielectric_srgb(hex_rgb_srgb("#2c313a") * (0.95 + fbm_d[y0:y1, x0:x1, None] * 0.08) * np.where(gr, 0.68, 1.0)[:, :, None])
    sl, mty, mtx = _tile_grid(0.0, 0.0, 0.25, 0.5, ms)
    mgr = (((mtx > 0.26) & (mtx < 0.74)) & ((np.sin(mtx * math.tau * 6.0) > 0.74) | (np.sin(mty * math.tau * 22.0 + mtx * 3.0) > 0.86))).astype(np.float32)
    _fa(sl, np.clip(0.86 - mgr * 0.28, 0.5, 1.0), 0.88, 0.0)
    height[sl[0]:sl[1], sl[2]:sl[3]] = (1.0 - mgr) * 0.30

    (y0, y1, x0, x1), ry, rx = _tile_grid(0.25, 0.0, 0.50, 0.5, ds)
    rr, ra = np.hypot((rx - 0.5) * 2.0, (ry - 0.5) * 2.0), np.arctan2(ry - 0.5, rx - 0.5)
    pok, lug = (rr > 0.24) & (rr < 0.76) & (np.cos(ra * 10.0) <= 0.18), (rr > 0.10) & (rr < 0.18) & (np.cos(ra * 5.0) > 0.65)
    diff[y0:y1, x0:x1] = np.where(pok[:, :, None], hex_rgb_srgb("#373d46"), np.where(lug[:, :, None], hex_rgb_srgb("#787f8a"), hex_rgb_srgb("#d0d7df"))) * (0.94 + fbm_d[y0:y1, x0:x1, None] * 0.08)
    sl, mry, mrx = _tile_grid(0.25, 0.0, 0.50, 0.5, ms)
    mr, ma = np.hypot((mrx - 0.5) * 2.0, (mry - 0.5) * 2.0), np.arctan2(mry - 0.5, mrx - 0.5)
    mpok = ((mr > 0.24) & (mr < 0.76) & (np.cos(ma * 10.0) <= 0.18)).astype(np.float32)
    _fa(sl, np.clip(0.95 - mpok * 0.35, 0.55, 1.0), 0.20 + mpok * 0.36, 0.92 - mpok * 0.45)
    height[sl[0]:sl[1], sl[2]:sl[3]] = (1.0 - mpok) * 0.42

    (y0, y1, x0, x1), _, _ = _tile_grid(0.50, 0.0, 0.75, 0.5, ds)
    diff[y0:y1, x0:x1] = np.clip(hex_rgb_srgb("#d2d8e0") * (0.97 + fbm_d[y0:y1, x0:x1, None] * 0.05), 0.0, 0.92)
    _fa(_tile_grid(0.50, 0.0, 0.75, 0.5, ms)[0], 0.96, 0.14, 0.96)
    (y0, y1, x0, x1), _, _ = _tile_grid(0.75, 0.0, 1.00, 0.5, ds)
    diff[y0:y1, x0:x1] = clamp_dielectric_srgb(hex_rgb_srgb("#2a2f38") * (0.92 + fbm_d[y0:y1, x0:x1, None] * 0.16))
    sl, _, _ = _tile_grid(0.75, 0.0, 1.00, 0.5, ms)
    _fa(sl, 0.78, np.clip(0.80 + fbm_m[sl[0]:sl[1], sl[2]:sl[3]] * 0.12, 0.68, 0.92), 0.0)
    height[sl[0]:sl[1], sl[2]:sl[3]] = fbm_m[sl[0]:sl[1], sl[2]:sl[3]] * 0.16

    (y0, y1, x0, x1), gy, gx = _tile_grid(0.0, 0.5, 0.25, 1.0, ds)
    slat = (np.sin(gy * math.tau * 7.0) > 0.45) | (np.sin(gx * math.tau * 5.0) > 0.82)
    diff[y0:y1, x0:x1] = np.where(slat[:, :, None], hex_rgb_srgb("#ced4dc"), hex_rgb_srgb("#282d35"))
    sl, mgy, mgx = _tile_grid(0.0, 0.5, 0.25, 1.0, ms)
    msl = ((np.sin(mgy * math.tau * 7.0) > 0.45) | (np.sin(mgx * math.tau * 5.0) > 0.82)).astype(np.float32)
    _fa(sl, 0.55 + msl * 0.40, 0.78 - msl * 0.60, msl * 0.94)
    height[sl[0]:sl[1], sl[2]:sl[3]] = msl * 0.48

    (y0, y1, x0, x1), hy, hx = _tile_grid(0.25, 0.5, 0.50, 1.0, ds)
    bulb = np.clip(1.0 - np.hypot((hx - 0.5) * 1.4, (hy - 0.5) * 1.6), 0.25, 1.0)
    diff[y0:y1, x0:x1] = np.clip(hex_rgb_srgb("#ebe4d0") * ((0.88 + 0.12 * np.sin(hx * math.tau * 18.0)) * (0.72 + 0.28 * bulb))[:, :, None], 0.0, 0.92)
    sl, mhy, mhx = _tile_grid(0.25, 0.5, 0.50, 1.0, ms)
    _fa(sl, 0.96, 0.08, 0.15)
    height[sl[0]:sl[1], sl[2]:sl[3]] = np.sin(mhx * math.tau * 14.0) * 0.16
    emis[sl[0]:sl[1], sl[2]:sl[3]] = hex_rgb_srgb("#fff4d8") * np.clip(1.0 - np.hypot((mhx - 0.5) * 1.3, (mhy - 0.5) * 1.4), 0.35, 1.0)[:, :, None]

    y0, y1, x0, x1 = int(0.50 * ds), int(0.75 * ds), int(0.50 * ds), int(0.75 * ds)
    diff[y0:y1, x0:x1] = _vice_plate_rgb(y1 - y0, x1 - x0)
    _fa(_tile_grid(0.50, 0.50, 0.75, 0.75, ms)[0], 0.92, 0.34, 0.0)
    (y0, y1, x0, x1), _, ax = _tile_grid(0.50, 0.75, 0.75, 1.00, ds)
    diff[y0:y1, x0:x1] = np.clip(hex_rgb_srgb("#d98622") * (0.86 + 0.14 * np.sin(ax * math.tau * 12.0))[:, :, None], 0.0, 0.92)
    sl, _, _ = _tile_grid(0.50, 0.75, 0.75, 1.00, ms)
    _fa(sl, 0.94, 0.12, 0.10)
    emis[sl[0]:sl[1], sl[2]:sl[3]] = hex_rgb_srgb("#ff9e24") * 0.80

    (y0, y1, x0, x1), ty, tx = _tile_grid(0.75, 0.5, 1.00, 1.0, ds)
    rev, rib = (ty > 0.36) & (ty < 0.64) & ((tx < 0.16) | (tx > 0.84)), (np.abs(ty - 0.5) < 0.045) | (ty < 0.07) | (ty > 0.93)
    diff[y0:y1, x0:x1] = np.clip(np.where(rib[:, :, None], hex_rgb_srgb("#484c52"), np.where(rev[:, :, None], hex_rgb_srgb("#dcdad4"), hex_rgb_srgb("#c41c22"))), 0.0, 0.90)
    sl, mty, mtx = _tile_grid(0.75, 0.5, 1.00, 1.0, ms)
    mrev, mrib = (mty > 0.36) & (mty < 0.64) & ((mtx < 0.16) | (mtx > 0.84)), (np.abs(mty - 0.5) < 0.045) | (mty < 0.07) | (mty > 0.93)
    mf = mrib.astype(np.float32)
    _fa(sl, 0.92, 0.10 + mf * 0.28, mf * 0.65)
    height[sl[0]:sl[1], sl[2]:sl[3]] = mf * 0.32
    emis[sl[0]:sl[1], sl[2]:sl[3]] = np.where((mrib | mrev)[:, :, None], 0.0, hex_rgb_srgb("#ff1218"))

    mat = make_arm_pbr_mat(
        "mat_cruiser_details", pack_jpeg_image("cruiser_details_diff", diff, "sRGB", 86),
        pack_jpeg_image("cruiser_details_arm", np.clip(arm, 0.0, 1.0), "Non-Color", 88),
        pack_jpeg_image("cruiser_details_nor", clamp_nor_gl(height_to_normal(height, strength=1.8), min_z=0.72), "Non-Color", 90),
        normal_strength=0.90, ext="EXTEND",
    )
    nt = mat.node_tree
    bsdf, tc = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), next(n for n in nt.nodes if n.type == "TEX_COORD")
    em_n = nt.nodes.new("ShaderNodeTexImage")
    em_n.image, em_n.extension = pack_jpeg_image("cruiser_details_emis", np.clip(emis, 0.0, 1.0), "sRGB", 88), "EXTEND"
    nt.links.new(tc.outputs["UV"], em_n.inputs["Vector"])
    nt.links.new(em_n.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 3.5
    return mat


def _arch_z_lift(y: float) -> float:
    return max((ARCH_CZ + math.sqrt(max(0.0, ARCH_R * ARCH_R - abs(y - ay) ** 2)) for ay in (REAR_AXLE_Y, FRONT_AXLE_Y) if abs(y - ay) < ARCH_R), default=0.0)


def _body_stations() -> list[tuple[float, float, float, float, float, float]]:
    return [
        (-2.18, 0.85, 0.905, 0.87, 0.31, 0.80), (-2.12, 0.88, 0.94, 0.895, 0.25, 0.85), (-1.82, 0.90, 0.95, 0.905, 0.22, 0.84),
        (-1.74, 0.91, 0.955, 0.905, 0.22, 0.845), (-1.62, 0.91, 0.96, 0.905, 0.22, 0.845), (-1.49, 0.91, 0.965, 0.905, 0.22, 0.848),
        (-1.36, 0.91, 0.965, 0.905, 0.22, 0.848), (-1.23, 0.91, 0.965, 0.905, 0.22, 0.848), (-1.10, 0.91, 0.96, 0.905, 0.22, 0.845),
        (-0.98, 0.91, 0.955, 0.905, 0.22, 0.84), (-0.88, 0.90, 0.95, 0.905, 0.22, 0.84), (-0.20, 0.90, 0.95, 0.905, 0.22, 0.835),
        (0.76, 0.90, 0.95, 0.905, 0.22, 0.835), (0.98, 0.91, 0.955, 0.905, 0.22, 0.83), (1.10, 0.91, 0.96, 0.90, 0.22, 0.825),
        (1.23, 0.91, 0.965, 0.90, 0.22, 0.82), (1.36, 0.91, 0.965, 0.90, 0.22, 0.815), (1.49, 0.91, 0.965, 0.90, 0.22, 0.805),
        (1.62, 0.91, 0.96, 0.895, 0.22, 0.795), (1.74, 0.91, 0.955, 0.89, 0.22, 0.785), (2.04, 0.89, 0.94, 0.875, 0.24, 0.755),
        (2.16, 0.85, 0.90, 0.85, 0.29, 0.72),
    ]


def _add_arch_flare(bm: bmesh.types.BMesh, sx: float, ay: float) -> None:
    segs, r_in, r_out, x_in, x_out = 12, ARCH_R - 0.008, ARCH_R + 0.048, sx * 0.91, sx * 0.985
    rings = [[bm.verts.new(p) for p in ((x_in, ay + math.cos(a) * r_in, ARCH_CZ + math.sin(a) * r_in), (x_out, ay + math.cos(a) * r_in, ARCH_CZ + math.sin(a) * r_in),
              (x_out, ay + math.cos(a) * r_out, ARCH_CZ + math.sin(a) * r_out), (x_in, ay + math.cos(a) * r_out, ARCH_CZ + math.sin(a) * r_out))]
             for a in (math.radians(10.0 + 160.0 * (i / segs)) for i in range(segs + 1))]
    for i in range(segs):
        for j in range(4):
            nj = (j + 1) % 4
            bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][nj], rings[i][nj]) if sx > 0 else (rings[i][nj], rings[i + 1][nj], rings[i + 1][j], rings[i][j]))
    bm.faces.new(rings[0][::-1] if sx > 0 else rings[0])
    bm.faces.new(rings[-1] if sx > 0 else rings[-1][::-1])


def _loft_closed(bm: bmesh.types.BMesh, rings: list, cz_override: float | None = None) -> None:
    n_k = len(rings[0])
    for i in range(len(rings) - 1):
        for j in range(n_k):
            nj = (j + 1) % n_k
            bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][nj], rings[i][nj]))
    for ring, front in ((rings[0], False), (rings[-1], True)):
        c = bm.verts.new((0.0, ring[0].co.y, cz_override if cz_override is not None else sum(v.co.z for v in ring) / len(ring)))
        for j in range(n_k):
            nj = (j + 1) % n_k
            bm.faces.new((c, ring[nj], ring[j]) if front else (c, ring[j], ring[nj]))


def _build_body(mat: bpy.types.Material) -> bpy.types.Object:
    bm, rings = bmesh.new(), []
    for y, wb, wm, wt, zb, zt in _body_stations():
        az, hb = _arch_z_lift(y), (0.028 if 0.76 <= y <= 2.04 else (0.014 if y <= -1.30 else 0.0))
        z_sb = max(zb, az)
        right = [(0.0, y, zb), (wb * 0.72, y, zb), ((wm + 0.022) if az > 0 else wb, y, z_sb), (wm, y, max(z_sb + 0.035, z_sb + (zt - z_sb) * 0.44)),
                 (wt, y, zt), (wt * 0.54, y, zt + 0.014), (wt * 0.24, y, zt + 0.018 + hb), (0.0, y, zt + 0.020 + hb)]
        rings.append([bm.verts.new(p) for p in right + [(-px, py, pz) for px, py, pz in reversed(right[1:-1])]])
    _loft_closed(bm, rings)

    def _strut(p0, p1, hx, hy):
        v0, v1 = mathutils.Vector(p0), mathutils.Vector(p1)
        vec = v1 - v0
        bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation((v0 + v1) * 0.5) @ mathutils.Vector((0, 0, 1)).rotation_difference(vec.normalized()).to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((hx * 2, hy * 2, vec.length, 1.0)))

    for sx in (-1.0, 1.0):
        _strut((sx * 0.84, 0.74, 0.82), (sx * 0.69, 0.20, 1.32), 0.030, 0.034)
        _strut((sx * 0.85, -0.22, 0.82), (sx * 0.71, -0.25, 1.32), 0.022, 0.028)
        _strut((sx * 0.84, -1.10, 0.82), (sx * 0.70, -0.84, 1.32), 0.044, 0.115)
        bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation((sx * 0.96, 0.58, 0.91)) @ mathutils.Matrix.Diagonal((0.15, 0.105, 0.088, 1.0)))
        bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation((sx * 0.89, 0.58, 0.885)) @ mathutils.Matrix.Diagonal((0.095, 0.048, 0.042, 1.0)))
        for ay in (REAR_AXLE_Y, FRONT_AXLE_Y):
            _add_arch_flare(bm, sx, ay)

    rf = [(-0.73, 1.278), (0.73, 1.278), (0.73, 1.290), (0.69, 1.322), (0.35, 1.345), (0.0, 1.352), (-0.35, 1.345), (-0.69, 1.322), (-0.73, 1.290)]
    _loft_closed(bm, [[bm.verts.new((px, py, pz)) for px, pz in rf] for py in (-0.94, -0.34, 0.28)], cz_override=1.305)
    bmesh.ops.create_cube(bm, size=1.0, matrix=mathutils.Matrix.Translation((0.0, -2.14, 0.862)) @ mathutils.Matrix.Diagonal((1.74, 0.12, 0.046, 1.0)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    hn = [f.normal.z for f in bm.faces if f.calc_center_median().y > 1.0 and f.calc_center_median().z > 0.72 and abs(f.normal.z) > 0.65]
    if hn and sum(hn) < 0.0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    me = bpy.data.meshes.new("cruiser_body")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("cruiser_body", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_bevel_and_weighted_normals(obj, width=0.011, segments=1, angle_deg=35.0, weight=70)
    bake_ao_cavity_height_vcol(obj, samples=12, distance=0.9)
    soften_vcol(obj, ao_floor=0.72, ao_blend=0.42, curv_blend=0.34, height_floor=0.44)
    return obj


def _build_glass(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    quads = [[(-0.79, 0.72, 0.85), (0.79, 0.72, 0.85), (0.67, 0.23, 1.29), (-0.67, 0.23, 1.29)],
             [(0.77, -1.25, 0.86), (-0.77, -1.25, 0.86), (-0.67, -0.90, 1.29), (0.67, -0.90, 1.29)]]
    for sx in (-1.0, 1.0):
        fq = [(sx * 0.825, 0.64, 0.855), (sx * 0.825, -0.20, 0.855), (sx * 0.698, -0.22, 1.285), (sx * 0.682, 0.21, 1.285)]
        rq = [(sx * 0.825, -0.25, 0.855), (sx * 0.825, -0.96, 0.855), (sx * 0.698, -0.77, 1.285), (sx * 0.698, -0.27, 1.285)]
        quads.extend([fq, rq] if sx > 0 else [fq[::-1], rq[::-1]])
    for q in quads:
        bm.faces.new([bm.verts.new(p) for p in q]).smooth = False
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("cruiser_glass")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("cruiser_glass", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = False
    return obj


def _add_wheel(bm, uv, cx: float, cy: float, cz: float, side: float) -> None:
    segs, hw, rim_r = 28, WHEEL_W * 0.5, 0.208
    prof = [(-hw * 0.90, rim_r), (-hw, rim_r + 0.045), (-hw * 0.96, WHEEL_R - 0.024), (-hw * 0.72, WHEEL_R),
            (hw * 0.72, WHEEL_R), (hw * 0.96, WHEEL_R - 0.024), (hw, rim_r + 0.045), (hw * 0.90, rim_r)]
    rings = [[bm.verts.new((cx + px, cy + math.cos(i / segs * math.tau) * pr, cz + math.sin(i / segs * math.tau) * pr)) for px, pr in prof] for i in range(segs)]
    u0, v0, u1, v1 = UV_TILES["tire"]
    n_p = len(prof) - 1
    for i in range(segs):
        r0, r1, va, vb = rings[i], rings[(i + 1) % segs], v0 + (i / segs) * (v1 - v0), v0 + ((i + 1) / segs) * (v1 - v0)
        for j in range(n_p):
            f = bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
            f.smooth, ua, ub = True, u0 + (j / n_p) * (u1 - u0), u0 + ((j + 1) / n_p) * (u1 - u0)
            for lp, tc in zip(f.loops, ((ua, va), (ua, vb), (ub, vb), (ub, va))):
                lp[uv].uv = tc
    ru0, rv0, ru1, rv1 = UV_TILES["rim"]
    rc, vc, rr = (ru0 + ru1) * 0.5, (rv0 + rv1) * 0.5, min(ru1 - ru0, rv1 - rv0) * 0.48
    la = [bm.verts.new((cx + side * hw * 0.90, cy + math.cos(i / segs * math.tau) * (rim_r + 0.010), cz + math.sin(i / segs * math.tau) * (rim_r + 0.010))) for i in range(segs)]
    lb = [bm.verts.new((cx + side * hw * 0.46, cy + math.cos(i / segs * math.tau) * (rim_r * 0.78), cz + math.sin(i / segs * math.tau) * (rim_r * 0.78))) for i in range(segs)]
    hub = bm.verts.new((cx + side * hw * 0.72, cy, cz))
    for i in range(segs):
        ni = (i + 1) % segs
        a0, a1 = ((i / segs) * math.tau, (ni / segs) * math.tau) if side > 0 else ((ni / segs) * math.tau, (i / segs) * math.tau)
        f1 = bm.faces.new((la[i], la[ni], lb[ni], lb[i]) if side > 0 else (la[ni], la[i], lb[i], lb[ni]))
        f2 = bm.faces.new((lb[i], lb[ni], hub) if side > 0 else (lb[ni], lb[i], hub))
        f1.smooth = f2.smooth = True
        for lp, tc in zip(f1.loops, ((rc + math.cos(a0) * rr, vc + math.sin(a0) * rr), (rc + math.cos(a1) * rr, vc + math.sin(a1) * rr),
                                     (rc + math.cos(a1) * rr * 0.72, vc + math.sin(a1) * rr * 0.72), (rc + math.cos(a0) * rr * 0.72, vc + math.sin(a0) * rr * 0.72))):
            lp[uv].uv = tc
        for lp, tc in zip(f2.loops, ((rc + math.cos(a0) * rr * 0.72, vc + math.sin(a0) * rr * 0.72), (rc + math.cos(a1) * rr * 0.72, vc + math.sin(a1) * rr * 0.72), (rc, vc))):
            lp[uv].uv = tc
    _add_box(bm, uv, (cx - side * 0.24, cy, cz + 0.06), (0.06, 0.72, 0.60), "dark", axis="yz")


def _build_details(mat: bpy.types.Material) -> bpy.types.Object:
    bm = bmesh.new()
    uv = bm.loops.layers.uv.verify()
    for sx in (-1.0, 1.0):
        for ay in (REAR_AXLE_Y, FRONT_AXLE_Y):
            _add_wheel(bm, uv, sx * WHEEL_X, ay, WHEEL_R, sx)
    for args in (
        ((0.0, 0.0, 0.205), (1.58, 3.92, 0.05), "dark", "xy", 0.0, False),
        ((0.0, 2.20, 0.34), (1.92, 0.135, 0.132), "chrome", "xz", 0.018, False),
        ((0.0, 2.27, 0.34), (1.76, 0.025, 0.042), "dark", "xz", 0.0, False),
        ((0.0, 2.28, 0.325), (0.32, 0.02, 0.155), "plate", "xz", 0.0, True),
        ((0.0, 2.155, 0.585), (0.74, 0.06, 0.25), "grille", "xz", 0.0, False),
        ((0.0, -2.20, 0.34), (1.92, 0.135, 0.132), "chrome", "xz", 0.018, False),
        ((0.0, -2.27, 0.34), (1.76, 0.025, 0.042), "dark", "xz", 0.0, False),
        ((0.0, -2.18, 0.60), (1.74, 0.05, 0.18), "chrome", "xz", 0.0, False),
        ((0.0, -2.205, 0.60), (1.66, 0.035, 0.145), "taillight", "xz", 0.0, False),
        ((0.0, -2.225, 0.595), (0.33, 0.02, 0.16), "plate", "xz", 0.0, False),
        ((0.0, 2.04, 0.785), (1.48, 0.016, 0.012), "dark", "xz", 0.0, False),
        ((0.0, -2.06, 0.865), (1.48, 0.016, 0.012), "dark", "xz", 0.0, False),
        ((0.0, 0.48, 0.83), (1.36, 0.36, 0.18), "dark", "xz", 0.0, False),
        ((-0.34, 0.32, 0.92), (0.30, 0.04, 0.30), "dark", "xz", 0.04, False),
        ((0.0, -0.92, 0.77), (1.32, 0.42, 0.36), "dark", "xz", 0.0, False),
        ((0.0, -1.08, 0.96), (1.30, 0.14, 0.30), "dark", "xz", 0.0, False),
    ):
        _add_box(bm, uv, *args)
    for gz in (0.455, 0.515, 0.585, 0.655, 0.715):
        _add_box(bm, uv, (0.0, 2.188, gz), (0.80 if gz in (0.455, 0.715) else 0.72, 0.03, 0.018), "chrome")
    for wx in (-0.34, 0.22):
        _add_box(bm, uv, (wx, 0.75, 0.855), (0.46, 0.025, 0.018), "dark")
    for p0, p1, w, h, t in (
        ((-0.79, 0.725, 0.852), (0.79, 0.725, 0.852), 0.024, 0.024, "dark"), ((-0.67, 0.23, 1.292), (0.67, 0.23, 1.292), 0.022, 0.022, "chrome"),
        ((-0.77, -1.255, 0.862), (0.77, -1.255, 0.862), 0.024, 0.024, "dark"), ((-0.67, -0.90, 1.292), (0.67, -0.90, 1.292), 0.022, 0.022, "chrome"),
    ):
        _add_seg(bm, uv, p0, p1, w, h, t)
    for sx in (-1.0, 1.0):
        for sy in (1.0, -1.0):
            _add_box(bm, uv, (sx * 0.42, sy * 2.265, 0.355), (0.065, 0.05, 0.155), "chrome", bevel=0.01)
            _add_box(bm, uv, (sx * 0.945, sy * 2.02, 0.34), (0.055, 0.32, 0.122), "chrome", bevel=0.012)
        for hx in (0.535, 0.745):
            _add_box(bm, uv, (sx * hx, 2.165, 0.59), (0.19, 0.05, 0.145), "headlight")
            _add_box(bm, uv, (sx * hx, 2.15, 0.59), (0.215, 0.04, 0.17), "chrome")
        for args in (
            ((sx * 0.52, -2.23, 0.22), (0.065, 0.14, 0.065), "chrome", "xz", 0.015),
            ((sx * 0.895, 2.11, 0.59), (0.085, 0.13, 0.125), "amber", "xz", 0.0),
            ((sx * 0.96, 0.0, 0.44), (0.035, 1.76, 0.048), "dark", "xz", 0.0),
            ((sx * 0.972, 0.0, 0.44), (0.015, 1.76, 0.018), "chrome", "xz", 0.0),
            ((sx * 0.872, -0.14, 0.848), (0.028, 1.72, 0.020), "chrome", "xz", 0.0),
            ((sx * 0.96, 0.525, 0.91), (0.115, 0.014, 0.068), "chrome", "xz", 0.0),
            ((sx * 0.36, -0.12, 0.65), (0.46, 0.44, 0.16), "dark", "xz", 0.0),
            ((sx * 0.36, -0.28, 0.88), (0.44, 0.12, 0.44), "dark", "xz", 0.0),
            ((sx * 0.36, -0.30, 1.15), (0.20, 0.10, 0.13), "dark", "xz", 0.0),
        ):
            _add_box(bm, uv, *args)
        _add_seg(bm, uv, (sx * 0.70, 0.22, 1.292), (sx * 0.71, -0.84, 1.292), 0.020, 0.020, "chrome")
        _add_seg(bm, uv, (sx * 0.835, -0.22, 0.85), (sx * 0.708, -0.24, 1.29), 0.022, 0.026, "dark")
        _add_seg(bm, uv, (sx * 0.74, 0.78, 0.86), (sx * 0.74, 2.04, 0.785), 0.015, 0.014, "dark")
        _add_seg(bm, uv, (sx * 0.74, -1.28, 0.865), (sx * 0.74, -2.06, 0.865), 0.015, 0.014, "dark")
        for dy in (0.72, -0.22, -1.04):
            _add_box(bm, uv, (sx * 0.953, dy, 0.56), (0.016, 0.016, 0.52), "dark")
        for hy in (0.14, -0.68):
            _add_box(bm, uv, (sx * 0.955, hy, 0.755), (0.03, 0.12, 0.032), "chrome")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("cruiser_details")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("cruiser_details", me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def _export_custom_lod1(out_path: str) -> str:
    lod1_path = f"{os.path.splitext(out_path)[0]}_lod1.glb"
    ratios, dups, meshes, orig_names = {"cruiser_body": 0.22, "cruiser_details": 0.25}, [], [], {}
    try:
        for name in ("cruiser_body", "cruiser_glass", "cruiser_details"):
            src = bpy.data.objects[name]
            orig_names[name] = (src.name, src.data.name)
            src.name = src.data.name = f"_src_{name}"
            dup = src.copy()
            dup.data = src.data.copy()
            dup.name = dup.data.name = name
            bpy.context.scene.collection.objects.link(dup)
            dups.append(dup)
            meshes.append(dup.data)
            if name in ratios:
                bpy.ops.object.select_all(action="DESELECT")
                dup.select_set(True)
                bpy.context.view_layer.objects.active = dup
                mod = dup.modifiers.new("Lod1Dec", "DECIMATE")
                mod.decimate_type, mod.ratio, mod.use_collapse_triangulate, mod.delimit = "COLLAPSE", ratios[name], True, {"UV", "SHARP"}
                bpy.ops.object.modifier_apply(modifier=mod.name)
                dup.data.validate(verbose=False)
            else:
                for p in dup.data.polygons:
                    p.use_smooth = False
        bpy.ops.object.select_all(action="DESELECT")
        for d in dups:
            d.select_set(True)
        bpy.context.view_layer.objects.active = dups[0]
        bpy.ops.export_scene.gltf(
            filepath=lod1_path, use_selection=True, export_format="GLB", export_yup=True, export_apply=True,
            export_texcoords=True, export_normals=True, export_vertex_color="ACTIVE", export_materials="EXPORT", export_image_format="AUTO",
        )
        total_t = sum(tri_count(d) for d in dups)
        print(f"EXPORTED LOD1 {os.path.basename(lod1_path)} | {os.path.getsize(lod1_path):,} bytes | {total_t:,} tris")
        assert total_t <= MAX_TRIS_LOD1, f"vice_cruiser LOD1 tris {total_t} > {MAX_TRIS_LOD1}"
    finally:
        for d in dups:
            bpy.data.objects.remove(d, do_unlink=True)
        for me in meshes:
            if me.users == 0:
                bpy.data.meshes.remove(me, do_unlink=True)
        for name, (on, dn) in orig_names.items():
            o = bpy.data.objects.get(f"_src_{name}")
            if o is not None:
                o.name, o.data.name = on, dn
    return lod1_path


def build_vice_cruiser(out_dir: str) -> None:
    clear_scene()
    body_mat = make_clearcoat_paint_mat("mat_cruiser_body", hex_to_linear("#dce0e4"), 0.20, 0.30, 1.0, 0.05)
    glass_mat = make_tinted_glass_mat("mat_cruiser_glass", hex_to_linear("#0e1b2a"), 0.04, 0.0, 1.52, 0.90, 0.90)
    objs = [_build_body(body_mat), _build_glass(glass_mat), _build_details(_build_detail_atlas_mat())]
    reground_z0(objs)
    drop_unused_images()
    total_tris = sum(tri_count(o) for o in objs)
    bmin, bmax = world_bounds(objs)
    print(f"vice_cruiser stats: {total_tris:,} tris | bounds min={[round(x,3) for x in bmin]} max={[round(x,3) for x in bmax]}")
    assert total_tris <= MAX_TRIS_LOD0, f"vice_cruiser LOD0 tris {total_tris} > {MAX_TRIS_LOD0}"
    out_path = os.path.join(out_dir, "vice_cruiser.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="ACTIVE")
    _export_custom_lod1(out_path)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    args = parser.parse_args(argv)
    os.makedirs(args.out_dir, exist_ok=True)
    build_vice_cruiser(args.out_dir)
