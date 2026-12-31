import * as THREE from 'three'
import { seededUnit } from '../../engine/shader-utils'

export function createCurbTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  // Weathered coral-limestone curb with dark base AO skirt and crisp mortar joints.
  const grad = ctx.createLinearGradient(0, 0, 0, size)
  grad.addColorStop(0.0, '#e2d6bf')
  grad.addColorStop(0.45, '#d1c2a8')
  grad.addColorStop(0.78, '#b8a88e')
  grad.addColorStop(1.0, '#a2947e')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  // Subtle alternating block-to-block warm/cool weathering aligned to mortar joints (16, 48, 80, 112).
  const blockTints = ['rgba(255,244,224,0.09)', 'rgba(92,78,60,0.10)', 'rgba(248,236,214,0.06)', 'rgba(110,94,74,0.09)']
  for (let b = 0; b < 4; b++) {
    ctx.fillStyle = blockTints[b]
    const x0 = 16 + b * 32
    ctx.fillRect(x0, 0, Math.min(32, size - x0), size)
    if (x0 + 32 > size) ctx.fillRect(0, 0, (x0 + 32) - size, size)
  }
  for (let i = 0; i < 420; i++) {
    const x = seededUnit(i * 3.7 + 1.1) * size
    const y = seededUnit(i * 5.9 + 0.4) * size
    const v = seededUnit(i * 8.3)
    ctx.fillStyle = v > 0.65 ? 'rgba(244,234,216,0.26)' : v > 0.3 ? 'rgba(130,116,96,0.22)' : 'rgba(72,62,48,0.24)'
    ctx.fillRect(x, y, 1.5 + seededUnit(i * 2.1) * 3.5, 1 + seededUnit(i * 4.3) * 2)
  }
  ctx.fillStyle = 'rgba(74,64,50,0.40)'
  for (let x = 16; x < size; x += 32) ctx.fillRect(x, 0, 2, size)
  ctx.fillStyle = 'rgba(244,236,220,0.22)'
  for (let x = 18; x < size; x += 32) ctx.fillRect(x, 0, 1, size * 0.7)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.repeat.set(4, 1)
  tex.anisotropy = 4
  return tex
}

/**
 * Builds a clean 20-sided hollow chamfered coral-stone curb ring (200 tris, zero hidden bottom cap).
 * Split normals per profile band give crisp vertical-vs-top bevel shading matching createCoastalBedGeometries.
 */
export function createPlanterCurbGeometry(
  innerR = 0.78,
  outerR = 0.96,
  height = 0.105,
  segs = 20,
): THREE.BufferGeometry {
  const prof: [number, number, number][] = [
    [outerR, -0.02, 1.0],
    [outerR, height * 0.78, 0.28],
    [outerR - 0.025, height, 0.02],
    [innerR + 0.02, height, 0.02],
    [innerR, height * 0.86, 0.25],
    [innerR, 0.018, 0.65],
  ]
  const pos: number[] = []
  const uvs: number[] = []
  const idx: number[] = []
  let baseVert = 0
  for (let k = 0; k < prof.length - 1; k++) {
    const [r0, y0, v0] = prof[k]
    const [r1, y1, v1] = prof[k + 1]
    for (let i = 0; i <= segs; i++) {
      const u = i / segs
      const a = u * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a)
      pos.push(ca * r0, y0, sa * r0, ca * r1, y1, sa * r1)
      uvs.push(u, v0, u, v1)
    }
    for (let i = 0; i < segs; i++) {
      const a = baseVert + i * 2
      const b = baseVert + (i + 1) * 2
      const c = b + 1
      const d = a + 1
      idx.push(a, d, b, b, d, c)
    }
    baseVert += (segs + 1) * 2
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

export function createBoulderDecalTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, size, size)
  const cx = size / 2
  const grad = ctx.createRadialGradient(cx, cx, size * 0.08, cx, cx, size * 0.48)
  grad.addColorStop(0.0, 'rgba(16,11,7,0.84)')
  grad.addColorStop(0.36, 'rgba(24,18,12,0.56)')
  grad.addColorStop(0.68, 'rgba(38,29,20,0.18)')
  grad.addColorStop(1.0, 'rgba(38,29,20,0.0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  for (let i = 0; i < 160; i++) {
    const a = seededUnit(i * 4.3 + 0.7) * Math.PI * 2
    const r = (0.14 + Math.sqrt(seededUnit(i * 6.7)) * 0.28) * size
    const alpha = Math.max(0.04, 0.28 * (1 - r / (size * 0.48)))
    ctx.fillStyle = i % 2 === 0 ? `rgba(34,25,16,${alpha.toFixed(3)})` : `rgba(68,52,36,${alpha.toFixed(3)})`
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 0.8 + seededUnit(i * 2.3) * 1.8, 0, Math.PI * 2)
    ctx.fill()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function createLeafParticleTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, size, size)
  const leafGrad = ctx.createLinearGradient(36, 20, 220, 236)
  leafGrad.addColorStop(0.0, '#f8f8f8')
  leafGrad.addColorStop(0.45, '#dcdcdc')
  leafGrad.addColorStop(1.0, '#b0b0b0')
  ctx.fillStyle = leafGrad
  ctx.beginPath()
  ctx.moveTo(128, 16)
  ctx.bezierCurveTo(212, 66, 222, 168, 128, 236)
  ctx.bezierCurveTo(34, 168, 44, 66, 128, 16)
  ctx.fill()
  ctx.strokeStyle = 'rgba(76,76,76,0.68)'
  ctx.lineWidth = 4
  ctx.beginPath(); ctx.moveTo(128, 26); ctx.lineTo(128, 228); ctx.stroke()
  ctx.lineWidth = 2.2
  for (let i = 1; i <= 4; i++) {
    const yy = 48 + i * 36
    ctx.beginPath(); ctx.moveTo(128, yy); ctx.lineTo(128 + 38 + i * 4, yy - 16); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(128, yy); ctx.lineTo(128 - 38 - i * 4, yy - 16); ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}

function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash2d(ix, iy), b = hash2d(ix + 1, iy)
  const c = hash2d(ix, iy + 1), d = hash2d(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

/**
 * Generates a noise-eroded wispy limestone mineral grit puff (3-octave warped fBM + fine sand flecks).
 * Zero smooth circular radial dots; warm cream-tan coquina tint so dust stays warm in shadow.
 */
export function createDustPuffTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const data = img.data
  const inv = 1 / size
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const nx = (px * inv - 0.5) * 2.0
      const ny = (py * inv - 0.5) * 2.0
      const warpX = smoothNoise(px * 0.06 + 3.1, py * 0.06 + 1.7) - 0.5
      const warpY = smoothNoise(px * 0.06 + 8.3, py * 0.06 + 4.9) - 0.5
      const r = Math.hypot(nx * 0.96 + warpX * 0.55, ny * 1.12 + warpY * 0.55)
      const n1 = smoothNoise(px * 0.075 + warpX * 2.1, py * 0.075 + warpY * 2.1)
      const n2 = smoothNoise(px * 0.16 + 11.4, py * 0.16 - 5.2)
      const n3 = smoothNoise(px * 0.34 - 4.7, py * 0.34 + 9.8)
      const fbm = n1 * 0.54 + n2 * 0.30 + n3 * 0.16
      const envelope = Math.max(0, Math.min(1, 1.0 - r * 1.08))
      const wispy = Math.max(0, Math.min(1, (envelope * 0.80 + fbm * 0.72 - 0.62) * 2.50))
      const grit = hash2d(px + 13.7, py + 29.1) > 0.972 && envelope > 0.12 ? 0.42 : 0.0
      const alpha = Math.max(0, Math.min(1, wispy * envelope * 0.86 + grit))
      const tone = 0.82 + 0.18 * fbm
      const i = (py * size + px) * 4
      data[i] = Math.round(Math.min(255, 252 * tone))
      data[i + 1] = Math.round(Math.min(255, 240 * tone))
      data[i + 2] = Math.round(Math.min(255, 214 * tone))
      data[i + 3] = Math.round(alpha * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 2
  return tex
}

/**
 * Builds an irregular fractured coquina limestone splinter (3-4.5cm span).
 */
export function createRockChipGeometry(): THREE.BufferGeometry {
  const geo = new THREE.OctahedronGeometry(0.020, 0)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const key = Math.round(x * 1000) * 17.3 + Math.round(y * 1000) * 31.7 + Math.round(z * 1000) * 53.1
    const jitter = 0.74 + seededUnit(key) * 0.50
    pos.setXYZ(i, x * jitter * 1.30, y * jitter * 0.42, z * jitter * 0.85)
  }
  geo.computeVertexNormals()
  return geo
}

/**
 * Thin tapered warm-white limestone flint ricochet spark needle (64x16, zero bloated halo).
 */
export function createStoneSparkTexture(): THREE.CanvasTexture {
  const w = 64, h = 16
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w * 0.56, h * 0.5)
  ctx.scale(w * 0.44, h * 0.34)
  const g = ctx.createRadialGradient(0, 0, 0.0, 0, 0, 1.0)
  g.addColorStop(0.0, 'rgba(255,250,235,1.0)')
  g.addColorStop(0.45, 'rgba(255,220,150,0.72)')
  g.addColorStop(1.0, 'rgba(255,190,110,0.0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

export function createCoastalBedGeometries(
  widthX = 3.85,
  lengthZ = 6.85,
  curbW = 0.22,
  height = 0.095,
): { mulchGeo: THREE.BufferGeometry; curbGeo: THREE.BufferGeometry } {
  const rOuter = 0.56, rInner = Math.max(0.32, rOuter - curbW)
  const makeLoop = (hx: number, hz: number, r: number, cornerSegs = 4): [number, number][] => {
    const pts: [number, number][] = []
    const corners: [number, number, number][] = [
      [hx - r, hz - r, 0],
      [-hx + r, hz - r, Math.PI * 0.5],
      [-hx + r, -hz + r, Math.PI],
      [hx - r, -hz + r, Math.PI * 1.5],
    ]
    for (const [cx, cz, a0] of corners) {
      for (let s = 0; s <= cornerSegs; s++) {
        const a = a0 + (s / cornerSegs) * (Math.PI * 0.5)
        pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r])
      }
    }
    return pts
  }
  const hx = widthX * 0.5, hz = lengthZ * 0.5
  const outerPts = makeLoop(hx, hz, rOuter, 4)
  const topOutPts = makeLoop(hx - 0.025, hz - 0.025, rOuter - 0.025, 4)
  const topInPts = makeLoop(hx - curbW + 0.02, hz - curbW + 0.02, rInner + 0.02, 4)
  const innerPts = makeLoop(hx - curbW, hz - curbW, rInner, 4)
  const n = outerPts.length
  const rings: [number, number][][] = [outerPts, outerPts, topOutPts, topInPts, innerPts, innerPts]
  const ys = [-0.02, height * 0.78, height, height, height * 0.86, 0.032]
  const vs = [1.0, 0.28, 0.02, 0.02, 0.25, 0.65]
  const pos: number[] = [], uvs: number[] = [], idx: number[] = []
  let arc = 0
  for (let i = 0; i <= n; i++) {
    const ii = i % n
    if (i > 0) {
      const p0 = outerPts[(i - 1) % n], p1 = outerPts[ii]
      arc += Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    }
    const u = arc * 0.45
    for (let k = 0; k < rings.length; k++) {
      const [px, pz] = rings[k][ii]
      pos.push(px, ys[k], pz)
      uvs.push(u, vs[k])
    }
  }
  const stride = rings.length
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < stride - 1; k++) {
      const a = i * stride + k, b = (i + 1) * stride + k
      const c = b + 1, d = a + 1
      idx.push(a, d, b, b, d, c)
    }
  }
  const curbGeo = new THREE.BufferGeometry()
  curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  curbGeo.setIndex(idx)
  curbGeo.computeVertexNormals()

  const mPos: number[] = [0, 0.038, 0], mUv: number[] = [0, 0], mIdx: number[] = []
  for (let i = 0; i < n; i++) {
    const [px, pz] = innerPts[i]
    mPos.push(px, 0.038, pz)
    mUv.push(px * 1.05, pz * 1.05)
  }
  for (let i = 0; i < n; i++) mIdx.push(0, 1 + ((i + 1) % n), 1 + i)
  const mulchGeo = new THREE.BufferGeometry()
  mulchGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3))
  mulchGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mUv, 2))
  mulchGeo.setIndex(mIdx)
  mulchGeo.computeVertexNormals()
  return { mulchGeo, curbGeo }
}
