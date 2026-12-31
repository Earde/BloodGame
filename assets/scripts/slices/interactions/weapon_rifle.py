"""Modular Blender 5.3 builder for the bolt-action rifle (weapon_rifle.glb).

Normalizes CC0 source ``bolt_action_rifle_7_62_1k.gltf`` (1.23 m long) into a single
joined mesh ``weapon_rifle_body`` (3 materials: stock/receiver, accessories, scope glass):
- Barrel points forward along **+Y in Blender** (**-Z in glTF** with ``export_yup=True``).
- Scope sits on top (**+Z in Blender** / **+Y in glTF**); bolt handle faces right (**+X**).
- Pistol-grip / receiver wrist near trigger centered at **(0, 0, 0)**.
- ARM ``occlusionTexture`` wired via ``glTF Material Output``, scalar guards set to ``1.0``,
  ``Non-Color`` normal/ARM maps, and textures capped at ``256``.
"""

from __future__ import annotations

import argparse
import math
import os
import sys
import bpy
import mathutils

_SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from lib.blender_utils import (
    SOURCES_DIR,
    apply_transform_and_unparent,
    clear_scene,
    decimate_object,
    downscale_scene_images,
    drop_unused_images,
    export_glb,
    mesh_objs,
    tri_count,
    world_bounds,
)
from lib.pbr_materials import ensure_node_tree, wire_gltf_occlusion

SOURCE_GLTF = os.path.join(
    SOURCES_DIR, "bolt_action_rifle_7_62", "bolt_action_rifle_7_62_1k.gltf"
)
# Source-space receiver/wrist pivot (trigger at x=[-0.296,-0.281], bore centerline y=0.0).
GRIP_PIVOT_SRC = (-0.285, 0.0, 0.010)
MAX_TEX_DIM = 256
MAX_MATERIALS = 4


def _wire_arm_occlusion_and_guards(mat: bpy.types.Material) -> None:
    """Wire ARM Red -> glTF Occlusion, enforce Non-Color/sRGB, and guard ORM scalars at 1.0."""
    nt = ensure_node_tree(mat)
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return

    base_inp = bsdf.inputs.get("Base Color")
    if base_inp is not None and base_inp.is_linked:
        src = base_inp.links[0].from_node
        if src.type == "TEX_IMAGE" and src.image is not None:
            src.image.colorspace_settings.name = "sRGB"

    norm_inp = bsdf.inputs.get("Normal")
    if norm_inp is not None and norm_inp.is_linked:
        nmap = norm_inp.links[0].from_node
        if nmap.type == "NORMAL_MAP" and nmap.inputs["Color"].is_linked:
            ntex = nmap.inputs["Color"].links[0].from_node
            if ntex.type == "TEX_IMAGE" and ntex.image is not None:
                ntex.image.colorspace_settings.name = "Non-Color"

    sep_node = None
    for key in ("Roughness", "Metallic"):
        inp = bsdf.inputs.get(key)
        if inp is not None and inp.is_linked:
            inp.default_value = 1.0
            from_node = inp.links[0].from_node
            if from_node.type in ("SEPARATE_COLOR", "SEPXYZ"):
                sep_node = from_node

    if sep_node is not None:
        col_inp = sep_node.inputs[0]
        if col_inp.is_linked:
            arm_node = col_inp.links[0].from_node
            if arm_node.type == "TEX_IMAGE" and arm_node.image is not None:
                arm_node.image.colorspace_settings.name = "Non-Color"
        red_out = sep_node.outputs.get("Red") or sep_node.outputs[0]
        wire_gltf_occlusion(nt, red_out)

    # Glass source uses an opaque JPG baseColorTexture wired to Alpha; keep clean alpha state.
    if "glass" in mat.name.lower():
        alpha_inp = bsdf.inputs.get("Alpha")
        if alpha_inp is not None and alpha_inp.is_linked:
            for link in list(alpha_inp.links):
                nt.links.remove(link)
            alpha_inp.default_value = 0.86
        if "IOR" in bsdf.inputs:
            bsdf.inputs["IOR"].default_value = 1.52
        mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else "OPAQUE"


def _join_and_orient_rifle(objs: list[bpy.types.Object]) -> bpy.types.Object:
    """Apply transforms, join all parts into weapon_rifle_body, orient +Y fwd, pivot at grip."""
    apply_transform_and_unparent(objs)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()

    rifle = bpy.context.view_layer.objects.active
    rifle.name = "weapon_rifle_body"
    rifle.data.name = "weapon_rifle_body"

    # Translate source grip/receiver pivot to origin, then rotate +90 deg Z:
    # source +X (muzzle) -> +Y Blender (-Z glTF), source -Y (bolt handle) -> +X right, +Z stays +Z.
    t_shift = mathutils.Matrix.Translation(
        (-GRIP_PIVOT_SRC[0], -GRIP_PIVOT_SRC[1], -GRIP_PIVOT_SRC[2])
    )
    r_fwd = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Z")
    rifle.data.transform(r_fwd @ t_shift)
    rifle.data.update()

    # Keep only active material slots used by polygons (assert <= MAX_MATERIALS).
    used_indices = {p.material_index for p in rifle.data.polygons}
    if len(rifle.data.materials) > MAX_MATERIALS or len(used_indices) > MAX_MATERIALS:
        raise RuntimeError(
            f"weapon_rifle_body exceeded {MAX_MATERIALS} materials: {len(rifle.data.materials)}"
        )

    return rifle


def build_weapon_rifle(out_dir: str) -> None:
    """Import, normalize, wire ARM occlusion, and export weapon_rifle.glb into out_dir."""
    if not os.path.exists(SOURCE_GLTF):
        raise FileNotFoundError(f"Missing rifle source glTF: {SOURCE_GLTF}")

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=SOURCE_GLTF)

    objs = mesh_objs()
    if not objs:
        raise RuntimeError(f"No mesh objects found in {SOURCE_GLTF}")

    rifle = _join_and_orient_rifle(objs)
    decimate_object(rifle, 6000, preserve_sharp=True)
    if not rifle.data.uv_layers:
        raise RuntimeError("weapon_rifle_body is missing TEXCOORD_0 UV layer")

    for mat in bpy.data.materials:
        _wire_arm_occlusion_and_guards(mat)

    downscale_scene_images(MAX_TEX_DIM)
    drop_unused_images()

    bmin, bmax = world_bounds([rifle])
    print(
        f"WEAPON_RIFLE ready | tris={tri_count(rifle):,} | mats={len(rifle.data.materials)} | "
        f"min={[round(x, 4) for x in bmin]} max={[round(x, 4) for x in bmax]} | "
        f"span={[round(bmax[i] - bmin[i], 4) for i in range(3)]}"
    )

    out_path = os.path.join(os.path.abspath(out_dir), "weapon_rifle.glb")
    export_glb(out_path, textures_max=False, export_vertex_color="NONE")


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Build weapon_rifle.glb via Blender 5.3")
    parser.add_argument(
        "--out-dir",
        required=True,
        help="Destination directory for weapon_rifle.glb",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_weapon_rifle(args.out_dir)
