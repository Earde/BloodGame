"""Shared procedural texture and PNG-packing helpers for Blender 5.3 asset builders.

Bypasses Blender 5.3's zero-byte generated-image pack bug by encoding 24-bit RGB PNGs via stdlib
struct/zlib, writing to a temp file, loading via ``bpy.data.images.load``, and packing into the GLB.
"""

from __future__ import annotations

import json
import math
import os
import re
import struct
import tempfile
import zlib

import bpy

try:
    import numpy as np
except ImportError:  # pragma: no cover - Blender 5.3 bundles numpy
    np = None  # type: ignore[assignment]


def hex_rgb_srgb(h: str) -> "np.ndarray":
    """Convert ``#rrggbb`` hex color to float32 RGB array in ``[0, 1]`` sRGB."""
    s = h.lstrip("#")
    return np.array([int(s[i : i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def tile_noise(h: int, w: int, fy: int, fx: int, seed: int):
    """Single tileable cosine-interpolated value-noise octave in ``[-0.5, 0.5]``."""
    rng = np.random.default_rng(seed)
    g = rng.random((fy, fx), dtype=np.float32) - 0.5
    ys = np.linspace(0.0, float(fy), h, endpoint=False, dtype=np.float32)
    xs = np.linspace(0.0, float(fx), w, endpoint=False, dtype=np.float32)
    yi, xi = np.floor(ys).astype(np.int32), np.floor(xs).astype(np.int32)
    sy = (0.5 - 0.5 * np.cos((ys - yi) * math.pi))[:, None]
    sx = (0.5 - 0.5 * np.cos((xs - xi) * math.pi))[None, :]
    y0, y1 = yi[:, None] % fy, (yi[:, None] + 1) % fy
    x0, x1 = xi[None, :] % fx, (xi[None, :] + 1) % fx
    top = g[y0, x0] * (1.0 - sx) + g[y0, x1] * sx
    bot = g[y1, x0] * (1.0 - sx) + g[y1, x1] * sx
    return top * (1.0 - sy) + bot * sy


def tileable_fbm(
    h: int,
    w: int,
    freq_y: int = 8,
    freq_x: int = 8,
    octaves: int = 3,
    seed: int = 11,
):
    """Multi-octave periodic fBM using doubling frequency and halving amplitude."""
    acc = np.zeros((h, w), dtype=np.float32)
    amp, norm = 1.0, 0.0
    for i in range(octaves):
        fy = max(2, min(h // 2, freq_y * (2 ** i)))
        fx = max(2, min(w // 2, freq_x * (2 ** i)))
        acc += tile_noise(h, w, fy, fx, seed + i * 73) * amp
        norm += amp
        amp *= 0.5
    return acc / max(1e-6, norm)


def fbm_tile(h: int, w: int, octaves: list[tuple[int, int, float]], seed: int):
    """Sum weighted periodic noise octaves ``(fy, fx, amp)`` normalized by total amplitude."""
    acc = np.zeros((h, w), dtype=np.float32)
    total = 0.0
    for idx, (fy, fx, amp) in enumerate(octaves):
        acc += tile_noise(h, w, fy, fx, seed + idx * 97) * amp
        total += amp
    return acc / max(1e-6, total)


def voronoi_edge_tile(h: int, w: int, cells_y: int, cells_x: int, seed: int):
    """Tileable cellular F2-F1 ridge/crack map in ``[0, 1]`` (0 = sharp fracture crease)."""
    rng = np.random.default_rng(seed)
    pts_y = rng.random((cells_y, cells_x), dtype=np.float32)
    pts_x = rng.random((cells_y, cells_x), dtype=np.float32)
    ys = np.linspace(0.0, float(cells_y), h, endpoint=False, dtype=np.float32)[:, None]
    xs = np.linspace(0.0, float(cells_x), w, endpoint=False, dtype=np.float32)[None, :]
    cy = np.floor(ys).astype(np.int32)
    cx = np.floor(xs).astype(np.int32)
    f1 = np.full((h, w), 1e9, dtype=np.float32)
    f2 = np.full((h, w), 1e9, dtype=np.float32)
    for dy in (-1, 0, 1):
        ny = cy + dy
        ny_m = ny % cells_y
        for dx in (-1, 0, 1):
            nx = cx + dx
            nx_m = nx % cells_x
            py = ny + pts_y[ny_m, nx_m]
            px = nx + pts_x[ny_m, nx_m]
            d = np.sqrt((py - ys) ** 2 + (px - xs) ** 2)
            swap = d < f1
            f2 = np.where(swap, f1, np.minimum(f2, d))
            f1 = np.where(swap, d, f1)
    return np.clip(f2 - f1, 0.0, 1.0)


def height_to_normal(height, strength: float = 2.4):
    """Convert periodic 2D heightfield to OpenGL-tangent normal map in ``[0, 1]``."""
    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * strength
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * strength
    nx, ny, nz = -gx, gy, np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack(((nx * inv_len) * 0.5 + 0.5, (ny * inv_len) * 0.5 + 0.5, (nz * inv_len) * 0.5 + 0.5), axis=-1)
    return np.clip(rgb, 0.0, 1.0)


def _encode_png(arr_u8, color_type: int, channels: int, flip_y: bool = False) -> bytes:
    arr = np.ascontiguousarray(np.flipud(arr_u8)) if flip_y else np.ascontiguousarray(arr_u8)
    h, w, _ = arr.shape
    rows = np.concatenate((np.zeros((h, 1), dtype=np.uint8), arr.reshape(h, w * channels)), axis=1)

    def _chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, color_type, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", zlib.compress(rows.tobytes(), 6)) + _chunk(b"IEND", b"")


def encode_rgb_png(rgb_u8, flip_y: bool = False) -> bytes:
    """Encode ``(H, W, 3)`` uint8 array as a valid 24-bit RGB PNG."""
    return _encode_png(rgb_u8, color_type=2, channels=3, flip_y=flip_y)


def encode_rgba_png(rgba_u8, flip_y: bool = False) -> bytes:
    """Encode ``(H, W, 4)`` uint8 array as a valid 32-bit RGBA PNG."""
    return _encode_png(rgba_u8, color_type=6, channels=4, flip_y=flip_y)


def _pack_png_bytes(
    name: str,
    arr,
    encoder,
    colorspace: str,
    *,
    flip_y: bool = False,
    verify: bool = False,
) -> bpy.types.Image:
    arr_u8 = np.clip(np.rint(arr * 255.0), 0.0, 255.0).astype(np.uint8)
    if verify:
        assert int(arr_u8.max()) > 0 and float(arr_u8.std()) > 0.0, f"{name}: zero or flat input pixels"
    png_bytes = encoder(arr_u8, flip_y=flip_y)
    if verify:
        assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n" and len(png_bytes) > 64, f"{name}: invalid PNG bytes"
    fd, tmp_path = tempfile.mkstemp(prefix=f"bg_{name}_", suffix=".png")
    try:
        with os.fdopen(fd, "wb") as fp:
            fp.write(png_bytes)
        img = bpy.data.images.load(tmp_path, check_existing=False)
        img.name = name
        img.colorspace_settings.name = colorspace
        img.pack()
        if verify:
            assert img.packed_file is not None and img.packed_file.size > 0, f"{name}: packed_file empty"
            buf = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
            img.pixels.foreach_get(buf)
            pix_rgb = buf.reshape(-1, 4)[:, :3]
            assert float(pix_rgb.max()) > 0.0 and float(pix_rgb.std()) > 0.0, f"{name}: Blender loaded zero/flat pixels"
        return img
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


def pack_rgb_png(
    name: str,
    rgb,
    colorspace: str = "Non-Color",
    *,
    flip_y: bool = False,
    verify: bool = False,
) -> bpy.types.Image:
    """Encode ``rgb`` float array in ``[0, 1]`` as PNG, load into Blender, and pack into GLB."""
    return _pack_png_bytes(name, rgb, encode_rgb_png, colorspace, flip_y=flip_y, verify=verify)


def pack_rgba_png(
    name: str,
    rgba,
    colorspace: str = "sRGB",
    *,
    flip_y: bool = False,
    verify: bool = False,
) -> bpy.types.Image:
    """Encode ``rgba`` float array in ``[0, 1]`` as 32-bit RGBA PNG, load into Blender, and pack."""
    return _pack_png_bytes(name, rgba, encode_rgba_png, colorspace, flip_y=flip_y, verify=verify)


def load_image_np(
    path: str,
    colorspace: str = "sRGB",
    scale_dim: int | None = None,
    channels: int = 3,
) -> "np.ndarray":
    """Load an image via Blender into a float32 ``(H, W, channels)`` numpy array and release it."""
    img = bpy.data.images.load(path, check_existing=False)
    try:
        img.colorspace_settings.name = colorspace
        if scale_dim is not None:
            img.scale(scale_dim, scale_dim)
        w, h = img.size[0], img.size[1]
        buf = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        rgba = buf.reshape((h, w, 4))
        return rgba[:, :, : max(1, min(4, channels))].copy()
    finally:
        bpy.data.images.remove(img)


SDF_GLYPHS: dict[str, list[tuple[float, float, float, float]]] = {
    "A": [(0.12, 1.0, 0.50, 0.0), (0.88, 1.0, 0.50, 0.0), (0.26, 0.66, 0.74, 0.66)],
    "C": [(0.84, 0.16, 0.66, 0.0), (0.66, 0.0, 0.34, 0.0), (0.34, 0.0, 0.16, 0.18),
          (0.16, 0.18, 0.16, 0.82), (0.16, 0.82, 0.34, 1.0), (0.34, 1.0, 0.66, 1.0),
          (0.66, 1.0, 0.84, 0.84)],
    "E": [(0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.86, 0.0), (0.18, 0.48, 0.74, 0.48), (0.18, 1.0, 0.86, 1.0)],
    "F": [(0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.86, 0.0), (0.18, 0.48, 0.72, 0.48)],
    "L": [(0.18, 0.0, 0.18, 1.0), (0.18, 1.0, 0.86, 1.0)],
    "M": [(0.12, 1.0, 0.12, 0.0), (0.12, 0.0, 0.50, 0.56), (0.88, 0.0, 0.50, 0.56), (0.88, 0.0, 0.88, 1.0)],
    "O": [(0.30, 0.0, 0.70, 0.0), (0.70, 0.0, 0.86, 0.20), (0.86, 0.20, 0.86, 0.80), (0.86, 0.80, 0.70, 1.0),
          (0.70, 1.0, 0.30, 1.0), (0.30, 1.0, 0.14, 0.80), (0.14, 0.80, 0.14, 0.20), (0.14, 0.20, 0.30, 0.0)],
    "P": [(0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.68, 0.0), (0.68, 0.0, 0.86, 0.16),
          (0.86, 0.16, 0.86, 0.38), (0.86, 0.38, 0.68, 0.52), (0.68, 0.52, 0.18, 0.52)],
    "R": [(0.18, 0.0, 0.18, 1.0), (0.18, 0.0, 0.68, 0.0), (0.68, 0.0, 0.86, 0.16),
          (0.86, 0.16, 0.86, 0.38), (0.86, 0.38, 0.68, 0.52), (0.68, 0.52, 0.18, 0.52), (0.50, 0.52, 0.86, 1.0)],
    "S": [(0.84, 0.14, 0.66, 0.0), (0.66, 0.0, 0.32, 0.0), (0.32, 0.0, 0.16, 0.16), (0.16, 0.16, 0.16, 0.34),
          (0.16, 0.34, 0.34, 0.48), (0.34, 0.48, 0.68, 0.52), (0.68, 0.52, 0.84, 0.68), (0.84, 0.68, 0.84, 0.84),
          (0.84, 0.84, 0.66, 1.0), (0.66, 1.0, 0.32, 1.0), (0.32, 1.0, 0.14, 0.84)],
    "U": [(0.16, 0.0, 0.16, 0.82), (0.16, 0.82, 0.34, 1.0), (0.34, 1.0, 0.66, 1.0),
          (0.66, 1.0, 0.84, 0.82), (0.84, 0.82, 0.84, 0.0)],
    # Clean open calligraphic ampersand: crisp upper loop, clear diagonal sweep, open lower bowl & right tail.
    "&": [(0.62, 0.30, 0.66, 0.16), (0.66, 0.16, 0.54, 0.02), (0.54, 0.02, 0.34, 0.02),
          (0.34, 0.02, 0.24, 0.16), (0.24, 0.16, 0.28, 0.34), (0.28, 0.34, 0.86, 1.00),
          (0.62, 0.30, 0.18, 0.66), (0.18, 0.66, 0.18, 0.86), (0.18, 0.86, 0.34, 1.00),
          (0.34, 1.00, 0.58, 0.98), (0.58, 0.98, 0.86, 0.60)],
}


def text_dist(h: int, w: int, text: str, x0: float, y0: float, cw: float, ch: float, pitch: float):
    """Compute pixelwise Euclidean distance field to vector SDF stroke glyphs."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.full((h, w), 1e9, np.float32)
    for i, ch_code in enumerate(text):
        cx = x0 + i * pitch
        for ax, ay, bx, by in SDF_GLYPHS.get(ch_code, ()):
            px0, py0 = cx + ax * cw, y0 + ay * ch
            dx, dy = (bx - ax) * cw, (by - ay) * ch
            t = np.clip(((xx - px0) * dx + (yy - py0) * dy) / max(1e-6, dx * dx + dy * dy), 0.0, 1.0)
            dist = np.minimum(dist, np.hypot(xx - (px0 + t * dx), yy - (py0 + t * dy)))
    return dist


def strip_glb_lod1_suffixes(glb_path: str) -> None:
    """Remove Blender duplicate '.001' suffixes from LOD1 mesh and node names inside the GLB JSON."""
    with open(glb_path, "rb") as fp:
        raw = fp.read()
    jlen, jtype = struct.unpack_from("<II", raw, 12)
    doc = json.loads(raw[20 : 20 + jlen].decode("utf-8").rstrip(" \x00"))
    for key in ("meshes", "nodes"):
        for item in doc.get(key, ()):
            if "name" in item:
                item["name"] = re.sub(r"\.\d{3}$", "", item["name"])
    jbytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    jbytes += b" " * ((4 - len(jbytes) % 4) % 4)
    rest = raw[20 + jlen :]
    header = struct.pack("<III", 0x46546C67, 2, 20 + len(jbytes) + len(rest))
    with open(glb_path, "wb") as fp:
        fp.write(header + struct.pack("<II", len(jbytes), jtype) + jbytes + rest)
