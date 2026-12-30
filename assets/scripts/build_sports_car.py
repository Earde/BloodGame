"""Headless Blender 5.3 script: builds a stylized low-poly GTA sports coupe (.glb).

Coordinate convention (export_yup=True maps Blender (X, Y, Z) -> glTF (X, Z, -Y)):
  - Front of car faces +Y in Blender -> -Z in glTF / Blood / Three.js (yaw = 0 forward).
  - Rear of car faces -Y in Blender -> +Z in glTF (faces chase camera).
  - Tires rest flush on Z = 0.0 in Blender -> Y = 0.0 in glTF.

Emits exactly 3 single-material mesh objects so each maps to 1 instanced draw call:
  - car_body   : white paintable shell (tinted per player via InstancedMesh.setColorAt)
  - car_trim   : tires, alloy rims, glasshouse, grille, splitter, diffuser, exhausts, wing (COLOR_0)
  - car_lights : front headlights & rear taillight bar (COLOR_0, unlit/emissive in projector)
"""

from __future__ import annotations

import math
import os
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector


def parse_out_path() -> str:
    argv = sys.argv
    if "--" in argv:
        args = argv[argv.index("--") + 1 :]
        if "--out" in args:
            idx = args.index("--out")
            if idx + 1 < len(args):
                return os.path.abspath(args[idx + 1])
    return os.path.abspath("sports_car.glb")


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def col_rgba(r: float, g: float, b: float, a: float = 1.0) -> tuple[float, float, float, float]:
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), a)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    color: tuple[float, float, float, float] | None = None,
    color_layer=None,
    bevel: float = 0.0,
) -> None:
    sx, sy, sz = size
    cx, cy, cz = center
    mat = Matrix.Translation(Vector((cx, cy, cz))) @ Matrix.Diagonal((sx, sy, sz, 1.0))
    before_faces = set(bm.faces)
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = res["verts"]
    if bevel > 0.0:
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    created_faces = [f for f in bm.faces if f not in before_faces]
    if color is not None and color_layer is not None:
        for f in created_faces:
            for loop in f.loops:
                loop[color_layer] = color


def add_prism_loft(
    bm: bmesh.types.BMesh,
    sections: list[tuple[float, float, float, float, float]],
    color: tuple[float, float, float, float] | None = None,
    color_layer=None,
) -> None:
    """Lofts symmetric rectangular/trapezoidal cross-sections along Y.

    Each section is (y, z_bottom, z_top, half_w_bottom, half_w_top).
    """
    rings = []
    for y, zb, zt, hwb, hwt in sections:
        v0 = bm.verts.new((-hwb, y, zb))
        v1 = bm.verts.new((hwb, y, zb))
        v2 = bm.verts.new((hwt, y, zt))
        v3 = bm.verts.new((-hwt, y, zt))
        rings.append((v0, v1, v2, v3))

    created_faces = []
    # Side quads connecting adjacent rings
    for i in range(len(rings) - 1):
        a0, a1, a2, a3 = rings[i]
        b0, b1, b2, b3 = rings[i + 1]
        created_faces.append(bm.faces.new((a0, a1, b1, b0)))  # bottom
        created_faces.append(bm.faces.new((a1, a2, b2, b1)))  # right
        created_faces.append(bm.faces.new((a2, a3, b3, b2)))  # top
        created_faces.append(bm.faces.new((a3, a0, b0, b3)))  # left

    # End caps
    r_start = rings[0]
    created_faces.append(bm.faces.new((r_start[0], r_start[3], r_start[2], r_start[1])))
    r_end = rings[-1]
    created_faces.append(bm.faces.new((r_end[0], r_end[1], r_end[2], r_end[3])))

    if color is not None and color_layer is not None:
        for f in created_faces:
            for loop in f.loops:
                loop[color_layer] = color


def add_cylinder_x(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    width: float,
    segments: int,
    color: tuple[float, float, float, float],
    color_layer,
) -> None:
    cx, cy, cz = center
    rot = Matrix.Rotation(math.pi / 2.0, 4, "Y")
    mat = Matrix.Translation(Vector((cx, cy, cz))) @ rot
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=width,
        matrix=mat,
    )
    verts = res["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        for loop in f.loops:
            loop[color_layer] = color


def add_cylinder_y(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float,
    length: float,
    segments: int,
    color: tuple[float, float, float, float],
    color_layer,
) -> None:
    cx, cy, cz = center
    rot = Matrix.Rotation(math.pi / 2.0, 4, "X")
    mat = Matrix.Translation(Vector((cx, cy, cz))) @ rot
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=length,
        matrix=mat,
    )
    verts = res["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        for loop in f.loops:
            loop[color_layer] = color


def finalize_object(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    flat_shade: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = not flat_shade

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_body_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("mat_car_body")
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.20
    return mat


def make_vertex_color_material(name: str, roughness: float, metallic: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Color"
    nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def build_car_body() -> bpy.types.Object:
    bm = bmesh.new()

    # Main sculpted coupe lower body lofted from rear (-Y) to front nose (+Y).
    # Each tuple: (y, z_bottom, z_top, half_w_bottom, half_w_top)
    lower_sections = [
        (-2.16, 0.34, 0.86, 0.90, 0.86),  # rear bumper tip
        (-1.90, 0.26, 0.94, 0.98, 0.94),  # rear deck lip
        (-1.10, 0.24, 0.94, 1.01, 0.97),  # rear haunches
        (-0.20, 0.24, 0.88, 0.99, 0.94),  # door waist
        (0.75, 0.24, 0.86, 0.98, 0.92),   # windshield base / cowl
        (1.65, 0.24, 0.72, 0.96, 0.88),   # sloped hood
        (2.14, 0.28, 0.56, 0.86, 0.78),   # front nose taper
        (2.22, 0.32, 0.48, 0.78, 0.70),   # front bumper apex
    ]
    add_prism_loft(bm, lower_sections)

    # Subtle chamfered fender flares tucked cleanly above the wheel wells.
    for side in (-1.0, 1.0):
        add_box(bm, (side * 0.94, 1.40, 0.72), (0.14, 0.90, 0.22), bevel=0.05)
        add_box(bm, (side * 0.96, -1.36, 0.76), (0.16, 0.96, 0.24), bevel=0.06)

    # Painted roof cap & pillars frame sitting cleanly over the glasshouse.
    roof_sections = [
        (-0.98, 1.24, 1.34, 0.72, 0.68),
        (-0.45, 1.28, 1.37, 0.74, 0.70),
        (0.18, 1.26, 1.35, 0.73, 0.69),
        (0.32, 1.21, 1.29, 0.72, 0.68),
    ]
    add_prism_loft(bm, roof_sections)

    # Side wing mirrors (tucked cleanly within 2.30m vehicle width budget).
    for side in (-1.0, 1.0):
        add_box(bm, (side * 0.91, 0.58, 0.94), (0.14, 0.12, 0.08), bevel=0.02)
        add_box(bm, (side * 1.00, 0.55, 0.98), (0.18, 0.14, 0.10), bevel=0.025)

    # Slight hood power bulge for sportiness.
    add_box(bm, (0.0, 1.30, 0.80), (0.88, 1.15, 0.08), bevel=0.03)

    return finalize_object("car_body", bm, make_body_material(), flat_shade=True)


def build_car_trim() -> bpy.types.Object:
    bm = bmesh.new()
    color_layer = bm.loops.layers.color.new("Color")

    c_tire = col_rgba(0.14, 0.15, 0.17)
    c_rim = col_rgba(0.82, 0.85, 0.89)
    c_hub = col_rgba(0.28, 0.30, 0.34)
    c_glass = col_rgba(0.16, 0.24, 0.34)
    c_dark = col_rgba(0.17, 0.18, 0.20)
    c_chrome = col_rgba(0.76, 0.79, 0.82)

    # 4 wheels: radius = 0.38m, center Z = 0.38m -> bottom sits FLUSH on Z = 0.0!
    wheel_radius = 0.38
    wheel_width = 0.26
    wheel_positions = [
        (-0.91, 1.40, wheel_radius),   # front left
        (0.91, 1.40, wheel_radius),    # front right
        (-0.93, -1.36, wheel_radius),  # rear left
        (0.93, -1.36, wheel_radius),   # rear right
    ]
    for wx, wy, wz in wheel_positions:
        side = -1.0 if wx < 0.0 else 1.0
        add_cylinder_x(bm, (wx, wy, wz), wheel_radius, wheel_width, 20, c_tire, color_layer)
        # Outer alloy rim ring
        add_cylinder_x(bm, (wx + side * 0.02, wy, wz), wheel_radius * 0.64, wheel_width, 16, c_rim, color_layer)
        # Center brake/lug hub
        add_cylinder_x(bm, (wx + side * 0.035, wy, wz), wheel_radius * 0.22, wheel_width, 10, c_hub, color_layer)

    # Sloped glasshouse (windshield, side windows, fastback rear glass).
    glass_sections = [
        (-1.42, 0.88, 0.94, 0.80, 0.76),  # rear glass base
        (-0.92, 0.90, 1.28, 0.82, 0.69),  # C-pillar / roof rear
        (0.24, 0.86, 1.29, 0.84, 0.70),   # A-pillar top
        (0.92, 0.82, 0.86, 0.86, 0.82),   # windshield base
    ]
    add_prism_loft(bm, glass_sections, c_glass, color_layer)

    # Front splitter & aggressive air intake grille (+Y front).
    add_box(bm, (0.0, 2.20, 0.26), (1.74, 0.22, 0.06), c_dark, color_layer, bevel=0.015)
    add_box(bm, (0.0, 2.20, 0.40), (1.16, 0.08, 0.16), c_dark, color_layer)

    # Side skirts connecting front and rear wheel arches.
    for side in (-1.0, 1.0):
        add_box(bm, (side * 1.00, 0.02, 0.25), (0.10, 1.72, 0.08), c_dark, color_layer)

    # Rear diffuser (-Y rear) & twin chrome exhaust tips.
    add_box(bm, (0.0, -2.14, 0.30), (1.42, 0.14, 0.14), c_dark, color_layer)
    for ex_x in (-0.42, 0.42):
        add_cylinder_y(bm, (ex_x, -2.20, 0.29), 0.055, 0.14, 10, c_chrome, color_layer)

    # Raised rear GT wing spoiler + dual pylons + endplates.
    add_box(bm, (0.0, -2.02, 1.13), (1.88, 0.30, 0.06), c_dark, color_layer, bevel=0.015)
    for side in (-1.0, 1.0):
        add_box(bm, (side * 0.54, -2.00, 1.00), (0.07, 0.20, 0.22), c_dark, color_layer)
        add_box(bm, (side * 0.94, -2.02, 1.14), (0.04, 0.36, 0.16), c_dark, color_layer)

    return finalize_object("car_trim", bm, make_vertex_color_material("mat_car_trim", 0.52, 0.25), flat_shade=True)


def build_car_lights() -> bpy.types.Object:
    bm = bmesh.new()
    color_layer = bm.loops.layers.color.new("Color")

    c_head = col_rgba(1.0, 0.97, 0.85)
    c_tail = col_rgba(1.0, 0.15, 0.12)

    # Front headlights (+Y face -> -Z in glTF).
    for side in (-1.0, 1.0):
        add_box(bm, (side * 0.64, 2.13, 0.52), (0.40, 0.10, 0.11), c_head, color_layer)

    # Rear taillight bars (-Y face -> +Z in glTF).
    for side in (-1.0, 1.0):
        add_box(bm, (side * 0.62, -2.16, 0.72), (0.50, 0.07, 0.11), c_tail, color_layer)

    # Subtle center rear brake light strip.
    add_box(bm, (0.0, -2.16, 0.74), (0.48, 0.05, 0.04), c_tail, color_layer)

    return finalize_object("car_lights", bm, make_vertex_color_material("mat_car_lights", 0.2, 0.0), flat_shade=True)


def main() -> None:
    out_path = parse_out_path()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    clear_scene()
    body = build_car_body()
    trim = build_car_trim()
    lights = build_car_lights()

    # Apply transforms cleanly and select all 3 objects for export.
    bpy.ops.object.select_all(action="DESELECT")
    for obj in (body, trim, lights):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"Exported sports car GLB to: {out_path}")


if __name__ == "__main__":
    main()
