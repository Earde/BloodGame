"""Shared intra-slice Blender 5.3 helpers for F07 coastal foliage & limestone boulder assets."""

from __future__ import annotations

import json
import os
import re
import struct

import bmesh
import bpy
import mathutils

from lib.blender_utils import apply_transform_and_unparent, export_glb, tri_count, world_bounds

# Exact X-gap partitions for CC0 shrub_04 after apply_transform_and_unparent.
CLUMP_SPLIT_BOUNDS = (
    (-1.0, 0.09),   # 0: ultra-sparse outlier (dropped)
    (0.09, 0.25),   # 1: compact dense low-mid clump (111 leaves)
    (0.25, 0.385),  # 2: tall upright clump (101 leaves)
    (0.385, 1.0),   # 3: fullest hero clump with intact side branch (180 leaves)
)


def iter_vert_components(bm: bmesh.types.BMesh):
    """Yield (verts, face_indices) connected components via edge adjacency."""
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    seen: set[int] = set()
    for seed in bm.verts:
        if seed.index in seen:
            continue
        stack, seen_here, c_verts, c_faces = [seed], {seed.index}, [], set()
        while stack:
            cur = stack.pop()
            c_verts.append(cur)
            c_faces.update(f.index for f in cur.link_faces)
            for e in cur.link_edges:
                ov = e.other_vert(cur)
                if ov.index not in seen and ov.index not in seen_here:
                    seen_here.add(ov.index)
                    stack.append(ov)
        seen.update(seen_here)
        yield c_verts, c_faces


def iter_face_components(bm: bmesh.types.BMesh):
    """Yield (comp_faces, comp_edges) connected components via shared edges."""
    bm.faces.ensure_lookup_table()
    visited: set[int] = set()
    for seed in bm.faces:
        if seed.index in visited:
            continue
        stack, comp_faces = [seed], []
        visited.add(seed.index)
        comp_edges: set[bmesh.types.BMEdge] = set()
        while stack:
            f = stack.pop()
            comp_faces.append(f)
            for e in f.edges:
                comp_edges.add(e)
                for nf in e.link_faces:
                    if nf.index not in visited:
                        visited.add(nf.index)
                        stack.append(nf)
        yield comp_faces, comp_edges


def strip_glb_suffixes(glb_path: str) -> None:
    """Remove trailing Blender '.001'-style suffixes from glTF node and mesh names."""
    if not glb_path or not os.path.exists(glb_path):
        return
    with open(glb_path, "rb") as fp:
        raw = fp.read()
    jl = struct.unpack_from("<I", raw, 12)[0]
    meta = json.loads(raw[20 : 20 + jl].decode("utf-8"))
    for key in ("nodes", "meshes"):
        for item in meta.get(key, ()):
            if "name" in item:
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    jb = json.dumps(meta, separators=(",", ":")).encode("utf-8")
    jb += b" " * ((4 - len(jb) % 4) % 4)
    rest = raw[20 + jl :]
    hdr = struct.pack("<III", 0x46546C67, 2, 20 + len(jb) + len(rest))
    with open(glb_path, "wb") as fp:
        fp.write(hdr + struct.pack("<II", len(jb), 0x4E4F534A) + jb + rest)


def decimate_part(obj: bpy.types.Object, target_tris: int, preserve_uv: bool) -> None:
    """Collapse-decimate a mesh object toward target_tris, optionally preserving UV seams."""
    cur = tri_count(obj)
    if cur <= target_tris or cur == 0:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="FoliageDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.01, min(0.95, target_tris / float(cur)))
    mod.use_collapse_triangulate = True
    if preserve_uv:
        mod.delimit = {"UV"}
    bpy.ops.object.modifier_apply(modifier=mod.name)


def extract_faces_obj(src_obj: bpy.types.Object, keep: set[int], name: str) -> bpy.types.Object:
    """Duplicate src_obj and keep only face indices in keep."""
    dup = src_obj.copy()
    dup.data = src_obj.data.copy()
    dup.name = name
    bpy.context.scene.collection.objects.link(dup)
    cbm = bmesh.new()
    cbm.from_mesh(dup.data)
    drop = [f for f in cbm.faces if f.index not in keep]
    if drop:
        bmesh.ops.delete(cbm, geom=drop, context="FACES")
    cbm.to_mesh(dup.data)
    cbm.free()
    return dup


def split_shrub_clumps(
    src_obj: bpy.types.Object,
    clump_bounds: tuple[tuple[float, float], ...],
    budgets: dict[int, tuple[int, int]],
    prefix: str,
) -> dict[int, bpy.types.Object]:
    """Partition CC0 shrub_04 along X gaps, preserving leaf UVs over woody twig cylinders."""
    apply_transform_and_unparent([src_obj])
    bm = bmesh.new()
    bm.from_mesh(src_obj.data)
    leaf_groups: list[set[int]] = [set() for _ in clump_bounds]
    stem_groups: list[set[int]] = [set() for _ in clump_bounds]
    for c_verts, c_faces in iter_vert_components(bm):
        if c_faces:
            cx = sum(p.co.x for p in c_verts) / float(len(c_verts))
            g_idx = next(i for i, (x0, x1) in enumerate(clump_bounds) if x0 <= cx < x1)
            if len(c_faces) <= 50:
                leaf_groups[g_idx].update(c_faces)
            elif len(c_faces) >= 200:
                stem_groups[g_idx].update(c_faces)
    bm.free()

    clumps: dict[int, bpy.types.Object] = {}
    for idx, (leaf_tris, stem_tris) in sorted(budgets.items()):
        leaf_obj = extract_faces_obj(src_obj, leaf_groups[idx], f"_{prefix}_leaf_{idx}")
        decimate_part(leaf_obj, leaf_tris, preserve_uv=True)
        piece_list = [leaf_obj]
        if stem_groups[idx]:
            stem_obj = extract_faces_obj(src_obj, stem_groups[idx], f"_{prefix}_stem_{idx}")
            decimate_part(stem_obj, stem_tris, preserve_uv=False)
            piece_list.append(stem_obj)
        bpy.ops.object.select_all(action="DESELECT")
        for p in piece_list:
            p.select_set(True)
        bpy.context.view_layer.objects.active = leaf_obj
        if len(piece_list) > 1:
            bpy.ops.object.join()
        clump = bpy.context.view_layer.objects.active
        clump.name = f"_{prefix}_clump_{idx}"
        bmin, bmax = world_bounds([clump])
        clump.data.transform(
            mathutils.Matrix.Translation((-(bmin[0] + bmax[0]) * 0.5, -(bmin[1] + bmax[1]) * 0.5, -bmin[2]))
        )
        clump.data.update()
        clumps[idx] = clump
    bpy.data.objects.remove(src_obj, do_unlink=True)
    return clumps


def orient_leaf_cards_outward(
    obj: bpy.types.Object,
    center: tuple[float, float, float] = (0.0, 0.0, 0.40),
    upward_bias: float = 0.25,
) -> int:
    """Flip open leaf-card components whose winding faces inward toward the canopy center."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    ctr = mathutils.Vector(center)
    up = mathutils.Vector((0.0, 0.0, upward_bias))
    to_flip: list[bmesh.types.BMFace] = []
    flipped_cards = 0
    for comp_faces, comp_edges in iter_face_components(bm):
        if len(comp_faces) > 50 or not any(len(e.link_faces) == 1 for e in comp_edges):
            continue
        total_area = 0.0
        avg_n = mathutils.Vector((0.0, 0.0, 0.0))
        avg_p = mathutils.Vector((0.0, 0.0, 0.0))
        for f in comp_faces:
            area = max(1e-6, f.calc_area())
            total_area += area
            avg_n += f.normal * area
            avg_p += f.calc_center_median() * area
        if total_area > 0.0 and avg_n.dot((avg_p / total_area - ctr) + up) < 0.0:
            to_flip.extend(comp_faces)
            flipped_cards += 1
    if to_flip:
        bmesh.ops.reverse_faces(bm, faces=to_flip)
        bm.normal_update()
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()
    return flipped_cards


def export_foliage_lod1(out_path: str, target_tris: int, drop_bark_u_min: float | None = 0.77) -> str:
    """Export UV-intact foliage LOD1 by dropping woody bark and smallest interior islands."""
    base, ext = os.path.splitext(out_path)
    lod1_path = f"{base}_lod1{ext}"
    src_obj = bpy.context.view_layer.objects.active
    if src_obj is None or src_obj.type != "MESH":
        raise RuntimeError(f"export_foliage_lod1 expects active mesh for {out_path}")

    orig_name = src_obj.name
    lod_obj = src_obj.copy()
    lod_obj.data = src_obj.data.copy()
    lod_obj.name = f"{orig_name}_lod1_tmp"
    bpy.context.scene.collection.objects.link(lod_obj)

    bmin, bmax = world_bounds([lod_obj])
    ctr = mathutils.Vector(((bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5, (bmin[2] + bmax[2]) * 0.45))

    bm = bmesh.new()
    bm.from_mesh(lod_obj.data)
    uv_layer = bm.loops.layers.uv.active
    islands: list[tuple[float, list[bmesh.types.BMFace], int]] = []
    stem_faces: list[bmesh.types.BMFace] = []
    total_tris = sum(max(1, len(f.verts) - 2) for f in bm.faces)
    for comp_faces, comp_edges in iter_face_components(bm):
        tris_here = sum(max(1, len(f.verts) - 2) for f in comp_faces)
        is_open_card = len(comp_faces) <= 50 and any(len(e.link_faces) == 1 for e in comp_edges)
        is_bark = False
        if drop_bark_u_min is not None and uv_layer is not None:
            loop_us = [lp[uv_layer].uv.x for f in comp_faces for lp in f.loops]
            is_bark = bool(loop_us) and (sum(loop_us) / float(len(loop_us))) >= drop_bark_u_min
        if is_bark or not is_open_card:
            stem_faces.extend(comp_faces)
            continue
        area = sum(f.calc_area() for f in comp_faces)
        avg_p = sum((f.calc_center_median() for f in comp_faces), mathutils.Vector()) / float(len(comp_faces))
        score = area + 0.22 * (avg_p - ctr).length
        islands.append((score, comp_faces, tris_here))

    islands.sort(key=lambda item: item[0])
    # Keep grounded lower woody stem faces (avg_z <= 0.36m, up to 60 tris) so mid/far LOD1s stay rooted.
    drop_faces: list[bmesh.types.BMFace] = []
    kept_stem_tris = 0
    for f in sorted(stem_faces, key=lambda fc: fc.calc_center_median().z):
        ft = max(1, len(f.verts) - 2)
        if f.calc_center_median().z <= 0.36 and kept_stem_tris + ft <= 60:
            kept_stem_tris += ft
        else:
            drop_faces.append(f)
    dropped_stem_tris = sum(max(1, len(f.verts) - 2) for f in drop_faces)
    total_tris -= dropped_stem_tris
    kept_islands: list[list[bmesh.types.BMFace]] = []
    for _score, comp_faces, tris_here in islands:
        if total_tris > target_tris:
            drop_faces.extend(comp_faces)
            total_tris -= tris_here
        else:
            kept_islands.append(comp_faces)
    if drop_faces:
        bmesh.ops.delete(bm, geom=drop_faces, context="FACES")
    # Inflate surviving outer leaf-card islands (1.45x around centroid) for lush cohesive LOD1 crowns.
    for comp_faces in kept_islands:
        verts = {v for f in comp_faces if f.is_valid for v in f.verts}
        if not verts:
            continue
        c = sum((v.co for v in verts), mathutils.Vector()) / float(len(verts))
        for v in verts:
            v.co = c + (v.co - c) * 1.45
            v.co.z = max(0.03, v.co.z)
    bm.to_mesh(lod_obj.data)
    bm.free()
    lod_obj.data.update()

    # Downscale packed textures on LOD1 only (LOD0 already exported); runtime shares LOD0 textures.
    seen_imgs: set[int] = set()
    for mat in lod_obj.data.materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                im = node.image
                if im.as_pointer() not in seen_imgs:
                    seen_imgs.add(im.as_pointer())
                    if im.has_data and (im.size[0] > 64 or im.size[1] > 64):
                        im.scale(64, 64)
                        im.pack()

    # Keep only the LOD1 object linked while exporting so the GLB contains a single clean mesh.
    src_collections = list(src_obj.users_collection)
    for col in src_collections:
        col.objects.unlink(src_obj)
    lod_obj.name = orig_name
    try:
        export_glb(lod1_path)
    finally:
        bpy.data.objects.remove(lod_obj, do_unlink=True)
        for col in src_collections:
            col.objects.link(src_obj)
        src_obj.name = orig_name
        bpy.context.view_layer.objects.active = src_obj

    strip_glb_suffixes(lod1_path)
    print(f"EXPORTED FOLIAGE LOD1 {os.path.basename(lod1_path)} | {os.path.getsize(lod1_path):,} bytes | {total_tris} tris")
    return lod1_path
