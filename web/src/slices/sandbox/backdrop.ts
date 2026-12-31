import * as THREE from 'three'
import { applyAtmosphericHeightFog, type AtmosphereFogUniforms } from '../../engine/atmosphere'
import type { PbrTextureSet } from '../../engine/materials'
import type { QualityTier } from '../../engine/renderer-core'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import { sampleEastShoreX, sampleWestParkHeight } from '../../engine/water'

function seededUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

function mergeIndexedGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vTotal = 0, iTotal = 0
  for (const g of geos) { vTotal += g.getAttribute('position').count; iTotal += g.index ? g.index.count : 0 }
  const pos = new Float32Array(vTotal * 3), norm = new Float32Array(vTotal * 3), uvs = new Float32Array(vTotal * 2), idx = new Uint32Array(iTotal)
  let vOff = 0, iOff = 0
  for (const g of geos) {
    const p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute, u = g.getAttribute('uv') as THREE.BufferAttribute | undefined
    pos.set(p.array as Float32Array, vOff * 3); norm.set(n.array as Float32Array, vOff * 3)
    if (u) uvs.set(u.array as Float32Array, vOff * 2)
    if (g.index) { const gi = g.index.array; for (let k = 0; k < gi.length; k++) idx[iOff + k] = gi[k] + vOff; iOff += gi.length }
    vOff += p.count; g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(norm, 3)); out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  out.setIndex(new THREE.BufferAttribute(idx, 1))
  return out
}

function buildCoastalRidgeArc(
  fogUniforms: AtmosphereFogUniforms, name: string,
  radiusX: number, radiusZ: number, centerZ: number, heightScale: number, phase: number, dayColor: string,
): { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial } {
  const segs = 128
  const geo = new THREE.PlaneGeometry(1, 1, segs, 1)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const u = i % (segs + 1)
    const isTop = Math.floor(i / (segs + 1)) === 0
    const ang = (u / segs) * Math.PI * 2
    const rx = radiusX + Math.sin(ang * 5.0 + phase) * 28.0 + Math.cos(ang * 9.0 - phase) * 14.0
    const rz = radiusZ + Math.cos(ang * 4.0 + phase) * 26.0
    if (isTop) {
      const h = (4.6 + Math.sin(ang * 6.0 + phase) * 3.1 + Math.cos(ang * 11.0 - phase * 1.4) * 2.4 + Math.sin(ang * 19.0 + 0.7) * 1.5 + Math.cos(ang * 27.0 - 0.5) * 0.9) * heightScale
      pos.setXYZ(i, Math.cos(ang) * rx, Math.max(1.4, h), centerZ + Math.sin(ang) * rz)
    } else {
      pos.setXYZ(i, Math.cos(ang) * rx, -6.5, centerZ + Math.sin(ang) * rz)
    }
  }
  geo.computeVertexNormals()
  const material = new THREE.MeshStandardMaterial({ color: dayColor, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.12, side: THREE.DoubleSide })
  applyAtmosphericHeightFog(material, fogUniforms)
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = name
  return { mesh, material }
}

function buildCurvedRoadRibbon(
  zStart: number, zEnd: number, segs: number, width: number, yOffset: number, curveSign: number, curveRate: number, sideOffset: number,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  const pos: number[] = [], uvs: number[] = [], idx: number[] = []
  for (let i = 0; i <= segs; i++) {
    const z = zStart + (zEnd - zStart) * (i / segs)
    const d = Math.abs(z - zStart)
    const cx = curveSign * curveRate * d * d + sideOffset
    const dxDz = curveSign * 2.0 * curveRate * d * (zEnd >= zStart ? 1 : -1)
    const invLen = 1.0 / Math.hypot(1.0, dxDz)
    const nx = invLen, nz = -dxDz * invLen, hw = width * 0.5
    pos.push(cx - nx * hw, yOffset, z - nz * hw, cx + nx * hw, yOffset, z + nz * hw)
    uvs.push(0, d / 16.0, width / 14.0, d / 16.0)
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2
    if (zEnd >= zStart) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

function applyCoastalTerrainShader(
  mat: THREE.MeshStandardMaterial, cacheKey: string,
  colA: string, colB: string, colC: string, freq: number, roughLo: number, roughHi: number,
): void {
  const cA = new THREE.Color(colA), cB = new THREE.Color(colB), cC = new THREE.Color(colC)
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.uniforms.uTerA = { value: cA }
    shader.uniforms.uTerB = { value: cB }
    shader.uniforms.uTerC = { value: cC }
    shader.uniforms.uTerFreq = { value: freq }
    shader.uniforms.uTerRLo = { value: roughLo }
    shader.uniforms.uTerRHi = { value: roughHi }
    shader.vertexShader = 'varying vec3 vBgWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBgWp = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader =
      `uniform vec3 uTerA;\nuniform vec3 uTerB;\nuniform vec3 uTerC;\nuniform float uTerFreq;\nuniform float uTerRLo;\nuniform float uTerRHi;\nvarying vec3 vBgWp;
      float bgWave(vec2 p) {
        return sin(p.x * 1.13 + sin(p.y * 0.71) * 1.45) * cos(p.y * 0.97 - cos(p.x * 0.63) * 1.25);
      }
      float bgSmoothFbm(vec2 p) {
        vec2 w = vec2(sin(p.y * 0.61 + 0.4), cos(p.x * 0.53 - 0.7)) * 0.85;
        float a = bgWave(p + w) * 0.5 + 0.5;
        float b = bgWave(p * 2.13 + vec2(3.7, -2.1) + w * 0.5) * 0.5 + 0.5;
        float c = bgWave(p * 4.47 + vec2(-1.9, 4.3)) * 0.5 + 0.5;
        return clamp(a * 0.52 + b * 0.30 + c * 0.18, 0.0, 1.0);
      }\n` +
      shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
        float mMix = bgSmoothFbm(vBgWp.xz * uTerFreq);
        float mDetail = bgSmoothFbm(vBgWp.xz * uTerFreq * 3.8 + vec2(7.3, -4.1));
        vec3 patchCol = mix(mix(uTerA, uTerB, smoothstep(0.24, 0.62, mMix)), uTerC, smoothstep(0.58, 0.86, mMix));
        diffuseColor.rgb *= patchCol * mix(0.84, 1.12, mDetail);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float mr = bgSmoothFbm(vBgWp.xz * uTerFreq * 2.7 + vec2(5.2, 1.7));
        roughnessFactor = mix(uTerRLo, uTerRHi, mr);`)
  })
}

function createCoastalFoliageCardTexture(): THREE.CanvasTexture {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, size, size)
  // Paint overlapping sea-grape leaves & saw-palmetto frond blades from dark core to sunlit lime tips.
  const cx = size * 0.5, baseY = size * 0.94
  for (let i = 0; i < 22; i++) {
    const t = i / 21, spread = (seededUnit(i * 3.7 + 1.2) - 0.5) * 2.15
    const len = size * (0.40 + seededUnit(i * 5.3 + 0.7) * 0.42), ang = -Math.PI * 0.5 + spread * 0.72
    const tipX = cx + Math.cos(ang) * len, tipY = baseY + Math.sin(ang) * len * 0.92
    const midX = (cx + tipX) * 0.5 + (seededUnit(i * 8.1) - 0.5) * 28, midY = (baseY + tipY) * 0.5 - 12
    const w = 18 + seededUnit(i * 2.9) * 22, shade = 0.42 + t * 0.48
    const bx = cx + (seededUnit(i * 6.1) - 0.5) * 34
    ctx.fillStyle = `rgb(${Math.round(76 * shade + t * 18)},${Math.round(118 * shade + t * 24)},${Math.round(64 * shade + t * 10)})`
    ctx.beginPath(); ctx.moveTo(bx, baseY + 6); ctx.quadraticCurveTo(midX - w * 0.65, midY, tipX, tipY); ctx.quadraticCurveTo(midX + w * 0.65, midY, bx, baseY + 6); ctx.fill()
  }
  for (let i = 0; i < 26; i++) {
    const lx = size * (0.16 + seededUnit(i * 4.3 + 3.1) * 0.68), ly = size * (0.28 + seededUnit(i * 7.1 + 1.9) * 0.58)
    const rad = 14 + seededUnit(i * 9.7) * 18, lit = 1.0 - ly / size
    ctx.fillStyle = `rgb(${Math.round(58 + lit * 56 + seededUnit(i * 2.1) * 14)},${Math.round(92 + lit * 68 + seededUnit(i * 5.9) * 18)},${Math.round(48 + lit * 30)})`
    ctx.beginPath(); ctx.ellipse(lx, ly, rad * 1.15, rad * 0.78, seededUnit(i * 3.1) * Math.PI, 0, Math.PI * 2); ctx.fill()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4
  return tex
}

function buildDuneShrubGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  // 4 intersecting curved foliage cards (32 tris/bush) with upward dome normals for soft night fill.
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI + (i % 2) * 0.22
    const g = new THREE.PlaneGeometry(1.85, 1.24, 2, 1)
    const p = g.getAttribute('position') as THREE.BufferAttribute
    for (let k = 0; k < p.count; k++) {
      const px = p.getX(k), py = p.getY(k)
      p.setZ(k, -(px * px) * 0.22 + (py > 0 ? 0.08 : -0.04))
    }
    g.translate(0, 0.52, 0)
    g.rotateX(i % 2 === 0 ? 0.12 : -0.10)
    g.rotateY(ang)
    g.computeVertexNormals()
    const n = g.getAttribute('normal') as THREE.BufferAttribute
    for (let k = 0; k < p.count; k++) {
      const dx = p.getX(k), dy = p.getY(k) + 0.35, dz = p.getZ(k)
      const inv = 1.0 / Math.max(1e-4, Math.hypot(dx, dy, dz))
      n.setXYZ(k, dx * inv, Math.max(0.45, dy * inv), dz * inv)
    }
    parts.push(g)
  }
  return mergeIndexedGeos(parts)
}

function buildLimestoneOutcropGeo(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1.0, 0)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const n = 0.82 + seededUnit(x * 13.7 + y * 7.3 + z * 19.1) * 0.34
    p.setXYZ(i, x * n, y < 0 ? y * 0.45 : y * 0.72 * n, z * n)
  }
  const nonIdx = g.toNonIndexed()
  g.dispose()
  nonIdx.computeVertexNormals()
  return nonIdx
}

function buildSteppedSkylineTowerGeo(): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(1.0, 0.56, 1.0); base.translate(0, 0.28, 0)
  const mid = new THREE.BoxGeometry(0.76, 0.28, 0.78); mid.translate(0, 0.70, 0)
  const crown = new THREE.BoxGeometry(0.46, 0.16, 0.48); crown.translate(0, 0.92, 0)
  return mergeIndexedGeos([base, mid, crown])
}
function applySkylineWindowShader(mat: THREE.MeshStandardMaterial, uSkNight: { value: number }): void {
  chainOnBeforeCompile(mat, 'bg-skyline-deco-win-v3', (sh) => {
    sh.uniforms.uSkNight = uSkNight
    sh.vertexShader = 'varying vec3 vSkWp;\nvarying vec3 vSkN;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      vec4 skLp = vec4(transformed, 1.0);
      mat3 skNm = mat3(modelMatrix);
      #ifdef USE_INSTANCING
      skLp = instanceMatrix * skLp; skNm = skNm * mat3(instanceMatrix);
      #endif
      vSkWp = (modelMatrix * skLp).xyz; vSkN = normalize(skNm * objectNormal + vec3(1e-5));`)
    sh.fragmentShader = 'uniform float uSkNight;\nvarying vec3 vSkWp;\nvarying vec3 vSkN;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float skWall = 1.0 - step(0.5, abs(vSkN.y)), skH = abs(vSkN.x) > abs(vSkN.z) ? vSkWp.z : vSkWp.x;
        float skFx = fract(skH / 2.6), skFy = fract(vSkWp.y / 3.4), skBand = step(0.88, skFy) * skWall;
        float skWin = smoothstep(0.14, 0.22, skFx) * (1.0 - smoothstep(0.78, 0.86, skFx)) * smoothstep(0.24, 0.34, skFy) * (1.0 - smoothstep(0.80, 0.88, skFy)) * skWall;
        vec3 skGlass = mix(vec3(0.24, 0.34, 0.45), vec3(0.08, 0.14, 0.24), uSkNight);
        diffuseColor.rgb = mix(diffuseColor.rgb * mix(0.95, 1.08, skBand), skGlass, skWin * mix(0.52, 0.82, uSkNight));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.44, 0.54, 0.66), vec3(0.10, 0.15, 0.25), uSkNight), smoothstep(82.0, 148.0, abs(vSkWp.x)) * 0.42);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float skRw = 1.0 - step(0.5, abs(vSkN.y)), skRh = abs(vSkN.x) > abs(vSkN.z) ? vSkWp.z : vSkWp.x;
        float skRm = smoothstep(0.16, 0.24, fract(skRh / 2.6)) * (1.0 - smoothstep(0.76, 0.84, fract(skRh / 2.6))) * smoothstep(0.26, 0.34, fract(vSkWp.y / 3.4)) * (1.0 - smoothstep(0.78, 0.86, fract(vSkWp.y / 3.4))) * skRw;
        roughnessFactor = mix(0.88, 0.28, skRm);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float skEw = 1.0 - step(0.5, abs(vSkN.y)), skEh = abs(vSkN.x) > abs(vSkN.z) ? vSkWp.z : vSkWp.x;
        float skEm = smoothstep(0.18, 0.26, fract(skEh / 2.6)) * (1.0 - smoothstep(0.74, 0.82, fract(skEh / 2.6))) * smoothstep(0.28, 0.36, fract(vSkWp.y / 3.4)) * (1.0 - smoothstep(0.76, 0.84, fract(vSkWp.y / 3.4))) * skEw;
        vec2 skC = vec2(skEh / 2.6, vSkWp.y / 3.4);
        float skW = sin(skC.x * 1.47 + sin(skC.y * 2.13) * 1.6) * cos(skC.y * 1.31 - cos(skC.x * 0.89) * 1.35) * 0.5 + 0.5;
        float skLit = smoothstep(0.58, 0.72, skW), skVar = 0.55 + 0.80 * (sin(skC.x * 2.91 + skC.y * 1.77) * 0.5 + 0.5);
        float skCyan = smoothstep(0.80, 0.90, sin(skC.x * 3.17 - skC.y * 2.41) * 0.5 + 0.5);
        totalEmissiveRadiance += mix(vec3(1.0, 0.72, 0.42), vec3(0.45, 0.78, 0.95), skCyan) * skLit * skVar * skEm * uSkNight;`)
  })
}

export interface CoastalBackdropHandle {
  ridge: THREE.Mesh
  beachMesh: THREE.Mesh
  westLandMesh: THREE.Mesh
  trackedTextures: THREE.Texture[]
  setNightMix: (night01: number) => void
  applyQuality: (tier: QualityTier) => void
  dispose: () => void
}

export function createCoastalBackdrop(
  scene: THREE.Scene, fogUniforms: AtmosphereFogUniforms, asphaltTex: PbrTextureSet,
): CoastalBackdropHandle {
  const outer = buildCoastalRidgeArc(fogUniforms, 'horizon_barrier_ridge', 435, 410, -25, 1.38, 0.4, '#5a6a82')
  const inner = buildCoastalRidgeArc(fogUniforms, 'coastal_headland_dunes', 330, 320, -35, 0.85, 2.1, '#2d6842')
  scene.add(outer.mesh); scene.add(inner.mesh)

  // East golden sand beach sloping smoothly into shared curving shoreline formula.
  const beachSegsZ = 40, bPos: number[] = [], bIdx: number[] = []
  for (let iz = 0; iz <= beachSegsZ; iz++) {
    const z = -280 + (iz / beachSegsZ) * 500
    const shoreX = sampleEastShoreX(z, 52.0)
    const crestLift = Math.sin(z * 0.055) * 0.14
    bPos.push(25.5, 0.06 + crestLift, z, 36.8 + Math.sin(z * 0.031) * 2.2, -0.18 + crestLift * 0.6, z, shoreX, -0.36, z, shoreX + 14.0, -1.25, z)
  }
  for (let iz = 0; iz < beachSegsZ; iz++) {
    const r0 = iz * 4, r1 = (iz + 1) * 4
    for (let c = 0; c < 3; c++) bIdx.push(r0 + c, r1 + c, r0 + c + 1, r1 + c, r1 + c + 1, r0 + c + 1)
  }
  const beachGeo = new THREE.BufferGeometry()
  beachGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3))
  beachGeo.setIndex(bIdx); beachGeo.computeVertexNormals()
  const beachMat = new THREE.MeshStandardMaterial({ color: '#d6c4a2', roughness: 1.0, metalness: 0.0, envMapIntensity: 0.14 })
  applyCoastalTerrainShader(beachMat, 'bg-beach-macro-v4', '#c9b492', '#f0dec0', '#ccb28c', 0.045, 0.80, 0.95)
  applyAtmosphericHeightFog(beachMat, fogUniforms)
  const beachMesh = new THREE.Mesh(beachGeo, beachMat)
  beachMesh.name = 'east_golden_beach'; beachMesh.receiveShadow = true; scene.add(beachMesh)

  // West continuous coastal park terraced flat behind Art Deco strip (x in [-51.5, -24.4], |z| < 88).
  const ss = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  const wSegsX = 18, wSegsZ = 38, wPos: number[] = [], wIdx: number[] = []
  for (let iz = 0; iz <= wSegsZ; iz++) {
    const z = -280 + (iz / wSegsZ) * 500
    const zBlend = Math.max(ss(82, 108, -z), ss(82, 108, z))
    for (let ix = 0; ix <= wSegsX; ix++) {
      const f = ix / wSegsX, x = -24.4 - f * f * 360.0
      const baseH = sampleWestParkHeight(x, z)
      const xBlend = ss(-51.0, -70.0, x)
      const h = -0.05 + (baseH + 0.05) * Math.max(xBlend, zBlend)
      wPos.push(x, h, z)
    }
  }
  const stride = wSegsX + 1
  for (let iz = 0; iz < wSegsZ; iz++) for (let ix = 0; ix < wSegsX; ix++) {
    const a = iz * stride + ix
    wIdx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride)
  }
  const westGeo = new THREE.BufferGeometry()
  westGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3))
  westGeo.setIndex(wIdx); westGeo.computeVertexNormals()
  const westMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1.0, metalness: 0.0, envMapIntensity: 0.12 })
  applyCoastalTerrainShader(westMat, 'bg-west-park-v9', '#144c26', '#216a34', '#398842', 0.052, 0.76, 0.96)
  applyAtmosphericHeightFog(westMat, fogUniforms)
  const westLandMesh = new THREE.Mesh(westGeo, westMat)
  westLandMesh.name = 'west_coastal_park'; westLandMesh.receiveShadow = true; scene.add(westLandMesh)

  // Low retaining curb tucked cleanly under planter limestone plinths (zero floating gap or z-fighting).
  const curbGeo = new THREE.BoxGeometry(0.36, 0.14, 420)
  const curbMat = new THREE.MeshStandardMaterial({ color: '#c9bc9f', roughness: 0.86, metalness: 0.0, envMapIntensity: 0.18 })
  applyAtmosphericHeightFog(curbMat, fogUniforms)
  const westCurb = new THREE.Mesh(curbGeo, curbMat)
  westCurb.position.set(-25.05, 0.04, -30); westCurb.receiveShadow = true; scene.add(westCurb)

  const extRoadGeo = mergeIndexedGeos([
    buildCurvedRoadRibbon(-92, -280, 22, 18.6, -0.008, -1, 0.00055, 0),
    buildCurvedRoadRibbon(92, 220, 14, 18.6, -0.008, -1, 0.00045, 0),
  ])
  const extRoadMat = new THREE.MeshStandardMaterial({
    color: '#cfd5df', map: asphaltTex.map, normalMap: asphaltTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85), roughnessMap: asphaltTex.armMap,
    roughness: 1.0, metalness: 0.0, envMapIntensity: 0.14,
  })
  applyAtmosphericHeightFog(extRoadMat, fogUniforms)
  const extRoad = new THREE.Mesh(extRoadGeo, extRoadMat); extRoad.receiveShadow = true; scene.add(extRoad)

  const extLineGeo = mergeIndexedGeos([
    buildCurvedRoadRibbon(-92, -280, 22, 0.42, 0.012, -1, 0.00055, 0),
    buildCurvedRoadRibbon(92, 220, 14, 0.42, 0.012, -1, 0.00045, 0),
  ])
  const extLineMat = new THREE.MeshStandardMaterial({ color: '#d8ab44', roughness: 0.80, metalness: 0.0, envMapIntensity: 0.14, polygonOffset: true, polygonOffsetFactor: -1 })
  applyAtmosphericHeightFog(extLineMat, fogUniforms)
  const extLine = new THREE.Mesh(extLineGeo, extLineMat); scene.add(extLine)

  const extWalkGeo = mergeIndexedGeos([
    buildCurvedRoadRibbon(-92, -280, 20, 15.6, 0.004, -1, 0.00055, 17.0),
    buildCurvedRoadRibbon(-92, -280, 20, 15.6, 0.004, -1, 0.00055, -17.0),
  ])
  const extWalkMat = new THREE.MeshStandardMaterial({ color: '#b9b6ae', roughness: 0.88, metalness: 0.0, envMapIntensity: 0.18 })
  chainOnBeforeCompile(extWalkMat, 'bg-ext-walk-grid-v4', (sh) => {
    sh.vertexShader = 'varying vec3 vEwWp;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvEwWp = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    sh.fragmentShader = 'varying vec3 vEwWp;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      vec2 tg = abs(fract(vEwWp.xz * 0.52) - 0.5);
      diffuseColor.rgb *= mix(1.0, 0.82, smoothstep(0.46, 0.495, max(tg.x, tg.y)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.24, 0.08), smoothstep(74.0, 92.0, abs(vEwWp.z)));`)
  })
  applyAtmosphericHeightFog(extWalkMat, fogUniforms)
  const extWalk = new THREE.Mesh(extWalkGeo, extWalkMat); extWalk.receiveShadow = true; scene.add(extWalk)

  // Faceted weathered coquina limestone outcrops nestled low into beach sand & promenade end (18 instances).
  const rockGeo = buildLimestoneOutcropGeo()
  const rockMat = new THREE.MeshStandardMaterial({ color: '#b9ab92', roughness: 0.96, metalness: 0.0, envMapIntensity: 0.10 })
  applyAtmosphericHeightFog(rockMat, fogUniforms)
  const boulderPool = new THREE.InstancedMesh(rockGeo, rockMat, 18)
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color()
  for (let i = 0; i < 18; i++) {
    const isEnd = i >= 12
    const z = isEnd ? -92 - (i - 12) * 4.5 : -80 + seededUnit(i * 3.7 + 1.1) * 165
    const x = isEnd ? 26.2 + (i % 3) * 3.2 : 31.0 + seededUnit(i * 5.9 + 2.3) * 16.0
    const sx = 0.75 + seededUnit(i * 7.3) * 1.15, sy = 0.30 + seededUnit(i * 9.1) * 0.34, sz = 0.7 + seededUnit(i * 11.3) * 1.1
    e.set((seededUnit(i * 3.1) - 0.5) * 0.18, seededUnit(i * 6.4) * Math.PI * 2, (seededUnit(i * 4.7) - 0.5) * 0.18); q.setFromEuler(e)
    p.set(x, -0.32 + sy * 0.12, z); sc.set(sx, sy, sz); m.compose(p, q, sc)
    boulderPool.setMatrixAt(i, m)
    boulderPool.setColorAt(i, col.setRGB(0.86 + seededUnit(i * 4.1) * 0.18, 0.84 + seededUnit(i * 2.9) * 0.16, 0.78 + seededUnit(i * 8.3) * 0.14))
  }
  boulderPool.count = 18; boulderPool.instanceMatrix.needsUpdate = true; if (boulderPool.instanceColor) boulderPool.instanceColor.needsUpdate = true
  boulderPool.receiveShadow = true; scene.add(boulderPool)

  // Alpha-tested leafy coastal sea-grape hedges & dune clusters strictly outside playable bounds (|x| > 25.5).
  const shrubCount = 220
  const shrubTex = createCoastalFoliageCardTexture()
  const shrubGeo = buildDuneShrubGeo()
  const shrubMat = new THREE.MeshStandardMaterial({
    color: '#c8e2b0', map: shrubTex, alphaTest: 0.42, side: THREE.DoubleSide,
    roughness: 0.90, metalness: 0.0, envMapIntensity: 0.16,
  })
  applyAtmosphericHeightFog(shrubMat, fogUniforms)
  const shrubPool = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubCount)
  shrubPool.name = 'coastal_dune_shrubs'
  for (let i = 0; i < shrubCount; i++) {
    let x: number, z: number, y: number, s: number
    if (i < 24) {
      x = i % 2 === 0 ? -25.8 - seededUnit(i * 3.5) * 6.2 : 25.8 + seededUnit(i * 4.9) * 5.2
      z = (i % 2 === 0 ? -88.0 - (Math.floor(i / 2) / 11) * 30.0 : -86.0 - (Math.floor(i / 2) / 11) * 26.0) + (seededUnit(i * 2.7) - 0.5) * 1.4
      y = x < 0 ? sampleWestParkHeight(x, z) - 0.10 : -0.14; s = 2.15 + seededUnit(i * 3.7) * 1.25
    } else if (i < 90) {
      const k = i - 24, side = k % 2 === 0 ? -1 : 1
      z = side * (84.0 + (Math.floor(k / 2) / 32) * 28.0) + (seededUnit(i * 2.3) - 0.5) * 1.8
      x = -25.8 - seededUnit(i * 3.1) * 8.5; y = sampleWestParkHeight(x, z) - 0.08; s = 2.15 + seededUnit(i * 5.3) * 1.45
    } else if (i < 188) {
      x = -54.0 - seededUnit(i * 4.7) * 62.0; z = -150 + seededUnit(i * 6.1) * 280
      y = sampleWestParkHeight(x, z) - 0.12; s = 2.7 + seededUnit(i * 8.9) * 2.9
    } else {
      z = -108 + seededUnit(i * 3.9) * 204; x = 27.6 + seededUnit(i * 7.7) * 9.5; y = -0.14; s = 0.88 + seededUnit(i * 9.7) * 0.65
    }
    e.set(0, seededUnit(i * 13.1) * Math.PI * 2, 0); q.setFromEuler(e)
    p.set(x, y, z); sc.set(s * (0.95 + seededUnit(i * 2.1) * 0.35), s * (0.85 + seededUnit(i * 4.3) * 0.35), s * (0.95 + seededUnit(i * 6.7) * 0.35))
    m.compose(p, q, sc); shrubPool.setMatrixAt(i, m)
    const tint = 0.76 + seededUnit(i * 11.9) * 0.32
    shrubPool.setColorAt(i, col.setRGB(tint * 0.90, tint * 1.04, tint * 0.84))
  }
  shrubPool.instanceMatrix.needsUpdate = true; if (shrubPool.instanceColor) shrubPool.instanceColor.needsUpdate = true
  shrubPool.receiveShadow = true; scene.add(shrubPool)

  // Distant Vice Coast downtown Art Deco skyline silhouette (1 draw call, 648 tris, 0 extra textures).
  const uSkNight = { value: 0.0 }
  const skylineTints = [0x748da6, 0x8299b0, 0x6f87a0, 0x90a6ba, 0x7a92aa, 0x8aa0b4].map((h) => new THREE.Color(h))
  const skylineGeo = buildSteppedSkylineTowerGeo()
  const skylineMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.86, metalness: 0.06, envMapIntensity: 0.14 })
  applySkylineWindowShader(skylineMat, uSkNight)
  applyAtmosphericHeightFog(skylineMat, fogUniforms)
  const skylinePool = new THREE.InstancedMesh(skylineGeo, skylineMat, 18)
  skylinePool.name = 'distant_vice_skyline'
  for (let i = 0; i < 18; i++) {
    const z = -145 + (i / 17) * 265 + (seededUnit(i * 5.7) - 0.5) * 8.0
    const x = -76.0 - (i % 2) * 26.0 - seededUnit(i * 3.9) * 32.0
    e.set(0, (seededUnit(i * 4.3) - 0.5) * 0.18, 0); q.setFromEuler(e)
    p.set(x, sampleWestParkHeight(x, z) - 0.8, z); sc.set(10.5 + seededUnit(i * 7.1) * 7.0, 20.0 + seededUnit(i * 11.3) * 28.0, 11.0 + seededUnit(i * 9.7) * 8.0)
    m.compose(p, q, sc); skylinePool.setMatrixAt(i, m); skylinePool.setColorAt(i, skylineTints[i % skylineTints.length])
  }
  skylinePool.count = 18; skylinePool.instanceMatrix.needsUpdate = true; if (skylinePool.instanceColor) skylinePool.instanceColor.needsUpdate = true
  skylinePool.castShadow = false; scene.add(skylinePool)

  const cOuterDay = new THREE.Color('#5a6a82'), cOuterNight = new THREE.Color('#101c34'), cInnerDay = new THREE.Color('#2d6842'), cInnerNight = new THREE.Color('#0c172c')
  const cBeachDay = new THREE.Color('#d6c4a2'), cBeachNight = new THREE.Color('#343c4a'), cWestDay = new THREE.Color('#ffffff'), cWestNight = new THREE.Color('#203428')
  const cCurbDay = new THREE.Color('#c9bc9f'), cCurbNight = new THREE.Color('#323846'), cWalkDay = new THREE.Color('#b9b6ae'), cWalkNight = new THREE.Color('#3a4250')
  const cRoadDay = new THREE.Color('#cfd5df'), cRoadNight = new THREE.Color('#94a2b8'), cLineDay = new THREE.Color('#d8ab44'), cLineNight = new THREE.Color('#6a5828')
  const cRockDay = new THREE.Color('#b9ab92'), cRockNight = new THREE.Color('#282e38'), cShrubDay = new THREE.Color('#c8e2b0'), cShrubNight = new THREE.Color('#7c9484')
  const cSkylineDay = new THREE.Color('#ffffff'), cSkylineNight = new THREE.Color('#122038')

  return {
    ridge: outer.mesh, beachMesh, westLandMesh, trackedTextures: [shrubTex],
    applyQuality(tier: QualityTier) { shrubPool.count = tier === 'medium' ? Math.min(48, shrubCount) : shrubCount; boulderPool.visible = true },
    setNightMix(night01: number) {
      const n = Math.max(0, Math.min(1, night01))
      outer.material.color.copy(cOuterDay).lerp(cOuterNight, n); inner.material.color.copy(cInnerDay).lerp(cInnerNight, n)
      beachMat.color.copy(cBeachDay).lerp(cBeachNight, n * 0.82); westMat.color.copy(cWestDay).lerp(cWestNight, n * 0.86)
      curbMat.color.copy(cCurbDay).lerp(cCurbNight, n * 0.82); extWalkMat.color.copy(cWalkDay).lerp(cWalkNight, n * 0.78)
      extRoadMat.color.copy(cRoadDay).lerp(cRoadNight, n); extLineMat.color.copy(cLineDay).lerp(cLineNight, n * 0.72)
      rockMat.color.copy(cRockDay).lerp(cRockNight, n * 0.84); shrubMat.color.copy(cShrubDay).lerp(cShrubNight, n * 0.72)
      skylineMat.color.copy(cSkylineDay).lerp(cSkylineNight, n * 0.88)
      uSkNight.value = n
    },
    dispose() {
      for (const obj of [outer.mesh, inner.mesh, beachMesh, westLandMesh, westCurb, extRoad, extLine, extWalk, boulderPool, shrubPool, skylinePool]) scene.remove(obj)
      for (const g of [outer.mesh.geometry, inner.mesh.geometry, beachGeo, westGeo, curbGeo, extRoadGeo, extLineGeo, extWalkGeo, rockGeo, shrubGeo, skylineGeo]) g.dispose()
      for (const mt of [outer.material, inner.material, beachMat, westMat, curbMat, extRoadMat, extLineMat, extWalkMat, rockMat, shrubMat, skylineMat]) mt.dispose()
      shrubTex.dispose()
    },
  }
}
