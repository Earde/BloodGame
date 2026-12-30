import * as THREE from 'three'

export interface VfxAtlasHandle {
  noiseAtlasTex: THREE.DataTexture
  smokePuffTex: THREE.DataTexture
  sparkGlintTex: THREE.DataTexture
  trackedTextures: THREE.DataTexture[]
  dispose: () => void
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function mod(n: number, p: number): number {
  return ((n % p) + p) % p
}

/** Deterministic integer hash in [0, 1) with periodic lattice wrap. */
function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = mod(ix, px)
  const wy = mod(iy, py)
  let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0
  h = ((h ^ (h >>> 13)) * 1274126177) | 0
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967296
}

function valueNoisePeriodic(x: number, y: number, px: number, py: number, seed: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)

  const a = hash2Periodic(ix, iy, px, py, seed)
  const b = hash2Periodic(ix + 1, iy, px, py, seed)
  const c = hash2Periodic(ix, iy + 1, px, py, seed)
  const d = hash2Periodic(ix + 1, iy + 1, px, py, seed)

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function fbmPeriodic(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let fx = baseFreqX
  let fy = baseFreqY

  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoisePeriodic(u * fx, v * fy, fx, fy, seed + i * 31)
    norm += amp
    amp *= 0.5
    fx *= 2
    fy *= 2
  }
  return sum / norm
}

/** Seamless periodic Voronoi caustic ridge (F2 - F1 sharpened & inverted). */
function voronoiRidgePeriodic(u: number, v: number, period: number, seed: number): number {
  const gx = u * period
  const gy = v * period
  const ix = Math.floor(gx)
  const iy = Math.floor(gy)
  const fx = gx - ix
  const fy = gy - iy

  let d1 = 999
  let d2 = 999

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox
      const cy = iy + oy
      const px = ox + 0.12 + 0.76 * hash2Periodic(cx, cy, period, period, seed)
      const py = oy + 0.12 + 0.76 * hash2Periodic(cx, cy, period, period, seed + 17)
      const dx = px - fx
      const dy = py - fy
      const dist = Math.hypot(dx, dy)
      if (dist < d1) {
        d2 = d1
        d1 = dist
      } else if (dist < d2) {
        d2 = dist
      }
    }
  }

  const edge = clamp01(d2 - d1)
  return Math.pow(1 - smoothstep(0.0, 0.34, edge), 2.2)
}

function buildNoiseAtlas(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4)
  let ptr = 0

  for (let y = 0; y < size; y++) {
    const v = y / size
    for (let x = 0; x < size; x++) {
      const u = x / size

      // R: periodic domain-warped FBM.
      const warpX = (fbmPeriodic(u, v, 4, 4, 3, 11) - 0.5) * 0.22
      const warpY = (fbmPeriodic(u, v, 4, 4, 3, 29) - 0.5) * 0.22
      const rFbm = fbmPeriodic(u + warpX, v + warpY, 6, 6, 4, 7)

      // G: 4:1 anisotropic painterly streaks (periodic).
      const gStreak = fbmPeriodic(u, v, 16, 4, 4, 43)

      // B: fine dissolve noise.
      const bDissolve = fbmPeriodic(u, v, 12, 12, 4, 71)

      // A: seamless periodic Voronoi caustic ridges.
      const aCaustic = voronoiRidgePeriodic(u, v, 6, 97)

      data[ptr++] = Math.round(clamp01(rFbm) * 255)
      data[ptr++] = Math.round(clamp01(gStreak) * 255)
      data[ptr++] = Math.round(clamp01(bDissolve) * 255)
      data[ptr++] = Math.round(clamp01(aCaustic) * 255)
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

function buildSmokePuff(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4)
  // Five organic offset lobes so puffs never read as flat circular discs.
  const lobes: Array<{ cx: number; cy: number; rx: number; ry: number; w: number }> = [
    { cx: 0.50, cy: 0.52, rx: 0.27, ry: 0.24, w: 0.92 },
    { cx: 0.35, cy: 0.48, rx: 0.21, ry: 0.19, w: 0.68 },
    { cx: 0.66, cy: 0.46, rx: 0.22, ry: 0.20, w: 0.72 },
    { cx: 0.44, cy: 0.34, rx: 0.20, ry: 0.18, w: 0.60 },
    { cx: 0.58, cy: 0.65, rx: 0.20, ry: 0.18, w: 0.58 },
  ]

  let ptr = 0
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1)
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1)

      let lobeField = 0
      for (const l of lobes) {
        const dx = (u - l.cx) / l.rx
        const dy = (v - l.cy) / l.ry
        lobeField += l.w * Math.exp(-(dx * dx + dy * dy) * 1.65)
      }
      lobeField = clamp01(lobeField * 0.78)

      const coarse = fbmPeriodic(u, v, 4, 4, 4, 131)
      const erosion = fbmPeriodic(u, v, 10, 10, 4, 167)

      // Smooth fade strictly to 0 before the quad border.
      const edgeDist = Math.hypot(u - 0.5, v - 0.5)
      const borderFade = 1 - smoothstep(0.32, 0.485, edgeDist)
      const silhouette = clamp01(smoothstep(0.16, 0.86, lobeField * (0.68 + 0.56 * coarse)) * borderFade)

      // Top-lit billow shading (canvas/texture v=1 is top when flipY=false? Use top=+v bias + lobe slope).
      const billowShade = clamp01(0.32 + 0.42 * v + 0.30 * coarse - 0.14 * (1 - lobeField))

      data[ptr++] = Math.round(billowShade * 255)
      data[ptr++] = Math.round(clamp01(coarse) * 255)
      data[ptr++] = Math.round(clamp01(erosion) * 255)
      data[ptr++] = Math.round(silhouette * 255)
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

function buildSparkGlint(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4)
  let ptr = 0

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1
      const r = Math.hypot(nx, ny)
      const ax = Math.abs(nx)
      const ay = Math.abs(ny)

      // Incandescent core + concave 4-point star cross + smooth radial falloff.
      const core = Math.exp(-r * r * 14.0)
      const halo = Math.exp(-r * r * 4.5) * 0.42
      const spikeX = Math.exp(-ay * 18.0) * Math.pow(Math.max(0, 1 - ax), 1.8)
      const spikeY = Math.exp(-ax * 18.0) * Math.pow(Math.max(0, 1 - ay), 1.8)
      const borderFade = 1 - smoothstep(0.75, 0.99, r)

      const intensity = clamp01((core + halo + 0.85 * (spikeX + spikeY)) * borderFade)
      const red = clamp01(intensity * 1.15)
      const green = clamp01(Math.pow(intensity, 1.05) * 1.0 + core * 0.25)
      const blue = clamp01(Math.pow(intensity, 1.55) * 0.92 + core * 0.35)

      data[ptr++] = Math.round(red * 255)
      data[ptr++] = Math.round(green * 255)
      data[ptr++] = Math.round(blue * 255)
      data[ptr++] = Math.round(intensity * 255)
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

/**
 * Bakes all procedural VFX textures once at startup (< 600 KiB VRAM, zero network fetches).
 */
export function createVfxAtlas(): VfxAtlasHandle {
  const noiseAtlasTex = buildNoiseAtlas(256)
  const smokePuffTex = buildSmokePuff(256)
  const sparkGlintTex = buildSparkGlint(128)
  const trackedTextures = [noiseAtlasTex, smokePuffTex, sparkGlintTex]

  return {
    noiseAtlasTex,
    smokePuffTex,
    sparkGlintTex,
    trackedTextures,
    dispose: () => {
      for (const tex of trackedTextures) {
        tex.dispose()
      }
    },
  }
}
