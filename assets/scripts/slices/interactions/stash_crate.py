"""Blender 5.3 builder for hero lootable stash crate (stash_crate.glb).

Imports Poly Haven CC0 ``wooden_military_crate_1k.gltf``, normalizes to
``1.15 x 0.56 x 0.62 m`` (glTF Y-up, ``minY = 0.0``, front facing ``-Z`` / Blender ``+Y``),
preserves ``crate_lid`` pivoted strictly on its rear top hinge edge so rotating ``crate_lid``
around ``+X`` swings it cleanly open ``0° -> 92°``, joins lower crate + source catch into
``crate_body``, wires ARM ``occlusionTexture`` via ``wire_gltf_occlusion``, and adds a
beveled brass latch plate + gunmetal bezel + emissive emerald LED (``crate_latch_led``).
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
import mathutils

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.blender_utils import (
    REPO_ROOT,
    SOURCES_DIR,
    apply_box_uv,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    downscale_scene_images,
    drop_unused_images,
    export_glb,
    hex_to_linear,
    make_beveled_box,
    mesh_objs,
    tri_count,
    world_bounds,
)
from lib.pbr_materials import (
    ensure_node_tree,
    make_emissive_mat,
    make_satin_alloy_mat,
    wire_gltf_occlusion,
)

SOURCE_GLTF = os.path.join(SOURCES_DIR, "wooden_military_crate", "wooden_military_crate_1k.gltf")
TARGET_W = 1.15  # X
TARGET_D = 0.62  # Blender Y -> glTF Z
TARGET_H = 0.56  # Blender Z -> glTF Y


def _wire_crate_pbr_material(mat: bpy.types.Material) -> None:
    """Enforce Non-Color ARM/normal, scalar guards 1.0, double-sided, and Occlusion link."""
    nt = ensure_node_tree(mat)
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        return

    mat.use_backface_culling = False
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    bsdf.inputs["Metallic"].default_value = 1.0

    # Ensure Base Color image is sRGB, ARM & normal are Non-Color, and wire ARM Red -> Occlusion.
    for link in list(nt.links):
        if link.to_node == bsdf and link.to_socket.name == "Base Color":
            if link.from_node.type == "TEX_IMAGE" and link.from_node.image:
                link.from_node.image.colorspace_settings.name = "sRGB"
                link.from_node.image.name = "wooden_military_crate_diff"
        elif link.to_node == bsdf and link.to_socket.name == "Normal":
            nmap = link.from_node
            if nmap.type == "NORMAL_MAP":
                for nlink in nmap.inputs["Color"].links:
                    if nlink.from_node.type == "TEX_IMAGE" and nlink.from_node.image:
                        nlink.from_node.image.colorspace_settings.name = "Non-Color"
                        nlink.from_node.image.name = "wooden_military_crate_nor_gl"
        elif link.to_node == bsdf and link.to_socket.name in ("Roughness", "Metallic"):
            sep = link.from_node
            if sep.type == "SEPARATE_COLOR":
                for slink in sep.inputs["Color"].links:
                    if slink.from_node.type == "TEX_IMAGE" and slink.from_node.image:
                        slink.from_node.image.colorspace_settings.name = "Non-Color"
                        slink.from_node.image.name = "wooden_military_crate_arm"
                wire_gltf_occlusion(nt, sep.outputs["Red"])


def _set_origin_keep_world(obj: bpy.types.Object, world_pivot: mathutils.Vector) -> None:
    """Move object origin to ``world_pivot`` without moving world-space geometry."""
    to_world = obj.matrix_world.copy()
    obj.data.transform(mathutils.Matrix.Translation(-world_pivot) @ to_world)
    obj.data.update()
    obj.matrix_world = mathutils.Matrix.Translation(world_pivot)


def _measure_front_plank_y(body_obj: bpy.types.Object) -> float:
    """Sample median front face Y (+Y front in Blender) across the center latch zone."""
    ys = [
        (body_obj.matrix_world @ v.co).y
        for v in body_obj.data.vertices
        if abs((body_obj.matrix_world @ v.co).x) < 0.10
        and 0.28 < (body_obj.matrix_world @ v.co).z < 0.44
        and (body_obj.matrix_world @ v.co).y > 0.20
    ]
    if not ys:
        _, bmax = world_bounds([body_obj])
        return bmax[1]
    ys.sort()
    return ys[len(ys) // 2]


def _build_latch_and_led(front_y: float) -> tuple[list[bpy.types.Object], bpy.types.Object]:
    """Create beveled brass latch plate, gunmetal bezel/rivets, and emissive emerald LED."""
    brass_mat = make_satin_alloy_mat("mat_crate_brass", hex_to_linear("#c49a4c"), roughness=0.24, metallic=0.92)
    steel_mat = make_satin_alloy_mat("mat_crate_steel", hex_to_linear("#464b52"), roughness=0.26, metallic=0.90)
    led_mat = make_emissive_mat(
        "mat_crate_led",
        base_color=hex_to_linear("#2ce082"),
        roughness=0.14,
        emission_color=hex_to_linear("#2fe0a4"),
        emission_strength=3.2,
        metallic=0.0,
    )

    # Mount sleek lock plate cleanly above the stenciled text and below the lid seam (z=0.498).
    cz = 0.422
    plate = make_beveled_box(
        "crate_latch_plate",
        size=(0.148, 0.020, 0.072),
        loc=(0.0, front_y + 0.006, cz),
        bevel_width=0.004,
        segments=2,
        mat=brass_mat,
    )
    bezel = make_beveled_box(
        "crate_led_bezel",
        size=(0.082, 0.010, 0.024),
        loc=(0.0, front_y + 0.016, cz + 0.013),
        bevel_width=0.003,
        segments=2,
        mat=steel_mat,
    )
    slot = make_beveled_box(
        "crate_latch_slot",
        size=(0.042, 0.008, 0.014),
        loc=(0.0, front_y + 0.016, cz - 0.016),
        bevel_width=0.002,
        segments=1,
        mat=steel_mat,
    )
    hardware: list[bpy.types.Object] = [plate, bezel, slot]
    for sx in (-0.058, 0.058):
        for sz in (cz - 0.022, cz + 0.022):
            rivet = make_beveled_box(
                "crate_latch_rivet",
                size=(0.010, 0.009, 0.010),
                loc=(sx, front_y + 0.016, sz),
                bevel_width=0.003,
                segments=1,
                mat=steel_mat,
            )
            hardware.append(rivet)

    led_obj = make_beveled_box(
        "crate_latch_led",
        size=(0.064, 0.008, 0.010),
        loc=(0.0, front_y + 0.020, cz + 0.013),
        bevel_width=0.002,
        segments=2,
        mat=led_mat,
    )
    led_obj.data.name = "crate_latch_led"
    for obj in (*hardware, led_obj):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        apply_box_uv(bm, scale=4.0, layer_name="UVMap")
        bm.to_mesh(obj.data)
        bm.free()
    return hardware, led_obj


def _build_interior_cradle() -> list[bpy.types.Object]:
    """Chamfered dark interior foam/divider rifle cradle resting flush inside crate_body."""
    steel_mat = bpy.data.materials.get("mat_crate_steel") or make_satin_alloy_mat(
        "mat_crate_steel", hex_to_linear("#464b52"), roughness=0.26, metallic=0.90
    )
    brass_mat = bpy.data.materials.get("mat_crate_brass") or make_satin_alloy_mat(
        "mat_crate_brass", hex_to_linear("#c49a4c"), roughness=0.24, metallic=0.92
    )

    # Interior cavity of wooden_military_crate: X in [-0.537, 0.537], Y in [-0.249, 0.249], floor Z=0.066, rim Z=0.504.
    parts: list[bpy.types.Object] = []
    # Main dark tray deck lifted neatly so the rifle cradle reads clearly when the lid opens +92 deg.
    parts.append(
        make_beveled_box(
            "crate_tray_base",
            size=(1.052, 0.478, 0.220),
            loc=(0.0, 0.0, 0.178),
            bevel_width=0.008,
            segments=1,
            mat=steel_mat,
        )
    )
    # Recessed longitudinal rear rifle bolster pads framing the weapon channel (Y in [-0.225, 0.085]).
    for sy in (-0.185, 0.055):
        parts.append(
            make_beveled_box(
                "crate_cradle_rail",
                size=(1.012, 0.058, 0.072),
                loc=(0.0, sy, 0.320),
                bevel_width=0.007,
                segments=1,
                mat=steel_mat,
            )
        )
    # Two notched U-cradle saddles (buttstock & barrel rests) spanning rear weapon bay.
    for sx in (-0.30, 0.30):
        for sy in (-0.165, 0.035):
            parts.append(
                make_beveled_box(
                    "crate_rifle_yoke",
                    size=(0.064, 0.076, 0.106),
                    loc=(sx, sy, 0.340),
                    bevel_width=0.008,
                    segments=1,
                    mat=steel_mat,
                )
            )
        parts.append(
            make_beveled_box(
                "crate_yoke_bridge",
                size=(0.062, 0.130, 0.044),
                loc=(sx, -0.065, 0.308),
                bevel_width=0.006,
                segments=1,
                mat=steel_mat,
            )
        )
        # Brass tie-down strap accent across each cradle yoke.
        parts.append(
            make_beveled_box(
                "crate_yoke_clip",
                size=(0.072, 0.022, 0.012),
                loc=(sx, -0.165, 0.394),
                bevel_width=0.002,
                segments=1,
                mat=brass_mat,
            )
        )

    # End cushion blocks gripping inner X walls cleanly below the lid seam.
    for sx in (-0.486, 0.486):
        parts.append(
            make_beveled_box(
                "crate_end_bolster",
                size=(0.068, 0.460, 0.108),
                loc=(sx, 0.0, 0.340),
                bevel_width=0.008,
                segments=1,
                mat=steel_mat,
            )
        )

    # Divided front magazine/accessory bay (Y in [0.095, 0.232]).
    for sx in (-0.15, 0.15):
        parts.append(
            make_beveled_box(
                "crate_mag_divider",
                size=(0.028, 0.138, 0.088),
                loc=(sx, 0.162, 0.330),
                bevel_width=0.005,
                segments=1,
                mat=steel_mat,
            )
        )
    parts.append(
        make_beveled_box(
            "crate_front_trim_bar",
            size=(0.904, 0.018, 0.022),
            loc=(0.0, 0.224, 0.376),
            bevel_width=0.003,
            segments=1,
            mat=brass_mat,
        )
    )
    parts.append(
        make_beveled_box(
            "crate_center_seam_bar",
            size=(0.904, 0.020, 0.016),
            loc=(0.0, 0.090, 0.370),
            bevel_width=0.003,
            segments=1,
            mat=brass_mat,
        )
    )

    for obj in parts:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        apply_box_uv(bm, scale=2.5, layer_name="UVMap")
        bm.to_mesh(obj.data)
        bm.free()
    return parts


def _join_into(objs: list[bpy.types.Object], name: str) -> bpy.types.Object:
    """Join ``objs`` preserving per-face materials and rename both object and mesh."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    return joined


def build_stash_crate(out_dir: str) -> None:
    """Build and export ``<out_dir>/stash_crate.glb``."""
    if not os.path.exists(SOURCE_GLTF):
        raise FileNotFoundError(f"Missing CC0 source glTF: {SOURCE_GLTF}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLTF)
    imported = mesh_objs()
    if not imported:
        raise RuntimeError("No mesh objects imported from wooden_military_crate_1k.gltf")

    body_src = bpy.data.objects.get("wooden_military_crate")
    lid_src = bpy.data.objects.get("wooden_military_crate_lid")
    latch_src = bpy.data.objects.get("wooden_military_crate_latch")
    if body_src is None or lid_src is None:
        raise RuntimeError(f"Expected crate + lid objects, got: {[o.name for o in imported]}")

    # Record raw hinge pivot in world space before baking scale/rotation.
    # Rotate 180 deg around Z so front (latch) faces +Y in Blender (-Z in glTF, game forward).
    rmat = mathutils.Matrix.Rotation(math.pi, 4, "Z")
    for o in imported:
        o.matrix_world = rmat @ o.matrix_world
    bpy.context.view_layer.update()

    bmin, bmax = world_bounds(imported)
    sx = TARGET_W / max(1e-5, bmax[0] - bmin[0])
    sy = TARGET_D / max(1e-5, bmax[1] - bmin[1])
    sz = TARGET_H / max(1e-5, bmax[2] - bmin[2])
    cx = (bmin[0] + bmax[0]) * 0.5
    cy = (bmin[1] + bmax[1]) * 0.5
    xf = mathutils.Matrix.Diagonal((sx, sy, sz, 1.0)) @ mathutils.Matrix.Translation((-cx, -cy, -bmin[2]))

    for o in imported:
        o.matrix_world = xf @ o.matrix_world
    bpy.context.view_layer.update()

    # Exact hinge pivot strictly on the rear top hinge edge (0, -half_depth, split_z) in Blender.
    hinge_raw = lid_src.matrix_world.translation.copy()
    hinge_pivot = mathutils.Vector((0.0, hinge_raw.y, hinge_raw.z))

    # Wire ARM occlusion, Non-Color maps, and scalar guards on imported material.
    for mat in bpy.data.materials:
        _wire_crate_pbr_material(mat)

    # Decimate high-density CC0 crate meshes to preserve scene triangle headroom.
    decimate_object(body_src, 3600, preserve_sharp=True)
    decimate_object(lid_src, 1300, preserve_sharp=True)

    # Separate lid keeps its local origin strictly at the rear hinge pivot.
    _set_origin_keep_world(lid_src, hinge_pivot)
    lid_src.name = "crate_lid"
    lid_src.data.name = "crate_lid"

    # Measure front plank face for flush brass latch plate + LED placement.
    front_y = _measure_front_plank_y(body_src)
    hardware, led_obj = _build_latch_and_led(front_y)
    cradle = _build_interior_cradle()

    # Apply transforms on body parts + hardware + cradle before joining into crate_body at (0, 0, 0).
    body_parts = [body_src] + ([latch_src] if latch_src is not None else []) + hardware + cradle
    apply_transform_and_unparent(body_parts)
    crate_body = _join_into(body_parts, "crate_body")
    _set_origin_keep_world(crate_body, mathutils.Vector((0.0, 0.0, 0.0)))

    # Normalize crate_latch_led transform cleanly (single emissive material for turntable nightEmissives).
    apply_transform_and_unparent([led_obj])
    _set_origin_keep_world(led_obj, led_obj.matrix_world.translation.copy())
    # Ensure UVMap exists on newly created meshes? Untextured PBR mats don't require UVs.

    # Keep packed textures crisp and <= 512px.
    downscale_scene_images(512)
    drop_unused_images()

    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "stash_crate.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="NONE")

    final_objs = mesh_objs()
    fmin, fmax = world_bounds(final_objs)
    print(
        f"STASH_CRATE | objs={[o.name for o in final_objs]} | mats={len(bpy.data.materials)} | "
        f"tris={sum(tri_count(o) for o in final_objs)} | "
        f"lid_hinge={[round(x, 4) for x in lid_src.location]} | "
        f"front_y={front_y:.4f} | min={[round(x, 4) for x in fmin]} max={[round(x, 4) for x in fmax]}"
    )


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build stash_crate.glb")
    parser.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "web", "public", "assets"))
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_stash_crate(args.out_dir)
