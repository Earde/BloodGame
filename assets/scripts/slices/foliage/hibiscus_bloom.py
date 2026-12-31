"""Procedural 5-petal hibiscus bloom atlas painter & 3D chalice attacher (foliage slice helper)."""

from __future__ import annotations

import math

import bmesh
import bpy
import mathutils
import numpy as np

from lib.texture_utils import hex_rgb_srgb
from slices.foliage.foliage_common import iter_face_components

# Unused UV corner verified empty (0 faces, 0 alpha) in shrub_04_1k.gltf.
BLOOM_UV = (0.008, 0.118, 0.680, 0.790)
BLOOM_PETAL_SEGS = 10


def paint_hibiscus_bloom(
    rgb: np.ndarray,
    alpha: np.ndarray,
    ao: np.ndarray,
    rough: np.ndarray,
    nor: np.ndarray,
    tex_dim: int = 512,
) -> None:
    """Paint a crisp 5-petal coral-crimson hibiscus blossom into BLOOM_UV."""
    u0, u1, v0, v1 = BLOOM_UV
    cu, cv = (u0 + u1) * 0.5, (v0 + v1) * 0.5
    half = (u1 - u0) * 0.5
    u_grid = np.linspace(0.0, 1.0, tex_dim, dtype=np.float32)[None, :]
    v_grid = np.linspace(0.0, 1.0, tex_dim, dtype=np.float32)[:, None]
    in_box = (u_grid >= u0) & (u_grid <= u1) & (v_grid >= v0) & (v_grid <= v1)

    du, dv = np.broadcast_arrays((u_grid - cu) / half, (v_grid - cv) / half)
    dist = np.sqrt(du * du + dv * dv)
    ang = np.arctan2(dv, du)

    petal_d = np.full_like(dist, 1e9)
    for k in range(5):
        a = k * (math.tau / 5.0) + 0.16
        petal_d = np.minimum(petal_d, np.sqrt((du - math.cos(a) * 0.44) ** 2 + (dv - math.sin(a) * 0.44) ** 2))
    bloom_mask = in_box & (petal_d <= 0.47) & (dist <= 0.92)

    vein = 0.5 + 0.5 * np.cos((ang - 0.16) * 35.0)
    seam = np.clip((np.abs(np.sin((ang - 0.16) * 2.5)) - 0.03) / 0.22, 0.62, 1.0)
    overlap = np.clip(0.74 + 0.26 * np.minimum(1.0, (((ang - 0.16) / (math.tau / 5.0)) % 1.0) / 0.28), 0.74, 1.0)
    petal_t = np.clip(dist / 0.90, 0.0, 1.0)

    throat, coral, rim = hex_rgb_srgb("#841a32"), hex_rgb_srgb("#d83856"), hex_rgb_srgb("#f26b7d")
    rim_w = np.clip((petal_t - 0.64) / 0.36, 0.0, 1.0)[:, :, None] * 0.58
    petal_rgb = throat[None, None, :] * (1.0 - petal_t[:, :, None]) + coral[None, None, :] * petal_t[:, :, None]
    petal_rgb = (petal_rgb * (1.0 - rim_w) + rim[None, None, :] * rim_w) * (
        (0.90 + 0.14 * vein[:, :, None]) * (0.72 + 0.28 * seam[:, :, None]) * overlap[:, :, None]
    )

    pollen_d = np.full_like(dist, 1e9)
    for k in range(7):
        a = k * (math.tau / 7.0)
        pollen_d = np.minimum(pollen_d, np.sqrt((du - math.cos(a) * 0.17) ** 2 + (dv - math.sin(a) * 0.17) ** 2))
    stamen_mask = bloom_mask & ((dist <= 0.18) | (pollen_d <= 0.065))
    core_mask = bloom_mask & (dist <= 0.075)

    rgb[in_box] = coral
    rgb[bloom_mask] = np.clip(petal_rgb[bloom_mask], 0.0, 1.0)
    rgb[stamen_mask] = hex_rgb_srgb("#e8b84a")
    rgb[core_mask] = hex_rgb_srgb("#b86b20")
    alpha[in_box] = 0.0
    alpha[bloom_mask] = 1.0

    ao[in_box] = 0.80
    ao[bloom_mask] = np.clip(0.72 + 0.18 * petal_t - 0.06 * (1.0 - seam), 0.70, 0.90)[bloom_mask]
    ao[stamen_mask] = 0.88
    rough[in_box] = 0.79
    rough[bloom_mask] = np.clip(0.76 + 0.06 * petal_t, 0.76, 0.82)[bloom_mask]
    rough[stamen_mask] = 0.88

    nx = np.clip(du * 0.30, -0.32, 0.32)
    ny = np.clip(dv * 0.30, -0.32, 0.32)
    nz = np.sqrt(np.maximum(0.50, 1.0 - nx * nx - ny * ny))
    nor[in_box] = np.stack((nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5), axis=-1)[in_box]


def sample_outer_leaf_anchors(
    obj: bpy.types.Object,
    group_centers: list[mathutils.Vector],
    count: int,
) -> list[tuple[mathutils.Vector, mathutils.Vector]]:
    """Sample well-spaced outer leaf vertex positions from all sub-shrubs across front/rear/top."""
    rng = np.random.default_rng(137)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    leaf_vert_indices: set[int] = set()
    for comp_faces, _comp_edges in iter_face_components(bm):
        if len(comp_faces) <= 50:
            for f in comp_faces:
                for v in f.verts:
                    leaf_vert_indices.add(v.index)

    per_group: list[list[tuple[float, mathutils.Vector, mathutils.Vector]]] = [[] for _ in group_centers]
    for vi in leaf_vert_indices:
        p = bm.verts[vi].co.copy()
        if p.z < 0.30:
            continue
        gi = min(range(len(group_centers)), key=lambda i: (p - group_centers[i]).length)
        rel = p - group_centers[gi]
        if rel.length < 0.24:
            continue
        out = rel.normalized()
        score = rel.length + 0.14 * max(0.0, out.z) + float(rng.uniform(0.0, 0.12))
        per_group[gi].append((score, p, out))
    bm.free()

    outer_buckets = [sorted(b, key=lambda item: item[0], reverse=True)[: max(1, int(len(b) * 0.55))] for b in per_group]
    for b in outer_buckets:
        rng.shuffle(b)

    chosen: list[tuple[mathutils.Vector, mathutils.Vector]] = []
    min_dist = 0.23
    targets = [count // len(group_centers) + (1 if i < count % len(group_centers) else 0) for i in range(len(group_centers))]
    for pass_scale in (1.0, 0.72, 0.45):
        for gi, bucket in enumerate(outer_buckets):
            have = sum(1 for cp, _ in chosen if min(range(len(group_centers)), key=lambda k: (cp - group_centers[k]).length) == gi)
            for _sc, p, out in bucket:
                if len(chosen) >= count or have >= targets[gi]:
                    break
                anchor = p - out * 0.025
                if any((anchor - cp).length < min_dist * pass_scale for cp, _ in chosen):
                    continue
                chosen.append((anchor, (out * 0.74 + mathutils.Vector((0.0, 0.0, 0.26))).normalized()))
                have += 1
    return chosen


def attach_hibiscus_blooms(obj: bpy.types.Object, anchors: list[tuple[mathutils.Vector, mathutils.Vector]]) -> int:
    """Append 3D cupped coral-crimson 5-petal hibiscus blossoms mapped cleanly to BLOOM_UV."""
    rng = np.random.default_rng(73)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv = bm.loops.layers.uv.verify()
    u0, u1, v0, v1 = BLOOM_UV
    cu, cv = (u0 + u1) * 0.5, (v0 + v1) * 0.5
    rad_uv = (u1 - u0) * 0.49

    for anchor, out in anchors:
        ref = mathutils.Vector((0.0, 0.0, 1.0) if abs(out.z) < 0.90 else (1.0, 0.0, 0.0))
        t1 = ref.cross(out).normalized()
        t2 = out.cross(t1).normalized()
        yaw = float(rng.uniform(0.0, math.tau))
        radius = float(rng.uniform(0.072, 0.092))
        cup_depth = float(rng.uniform(0.026, 0.036))

        v_ctr = bm.verts.new(anchor - out * 0.012)
        ring_v, ring_uv = [], []
        for k in range(BLOOM_PETAL_SEGS):
            ang = k * (math.tau / BLOOM_PETAL_SEGS) + yaw
            lobe_wave = 1.0 + 0.07 * math.sin(k * (math.tau / BLOOM_PETAL_SEGS) * 5.0)
            ruffle = 0.006 * math.cos(k * (math.tau / BLOOM_PETAL_SEGS) * 5.0)
            pos = anchor + (t1 * math.cos(ang) + t2 * math.sin(ang)) * (radius * lobe_wave) + out * (cup_depth + ruffle)
            ring_v.append(bm.verts.new(pos))
            u_local = k * (math.tau / BLOOM_PETAL_SEGS)
            ring_uv.append((cu + math.cos(u_local) * rad_uv, cv + math.sin(u_local) * rad_uv))

        for k in range(BLOOM_PETAL_SEGS):
            kn = (k + 1) % BLOOM_PETAL_SEGS
            f = bm.faces.new((v_ctr, ring_v[k], ring_v[kn]))
            f.smooth = True
            for lp, uv_c in zip(f.loops, ((cu, cv), ring_uv[k], ring_uv[kn])):
                lp[uv].uv = uv_c
            f.normal_update()
            if f.normal.dot(out) < 0.0:
                f.normal_flip()

    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return len(anchors)
