import * as THREE from 'three'
import type { PbrTextureSet } from '../../engine/materials'
import { createMeshPool } from '../../engine/pool'
import { chainOnBeforeCompile } from '../../engine/shader-utils'

export function setPoolsShadow(pools: readonly THREE.InstancedMesh[], cast: boolean, receive: boolean): void {
  for (let i = 0; i < pools.length; i++) {
    pools[i].castShadow = cast
    pools[i].receiveShadow = receive
  }
}

export function normalizeUnlitGlobeMat(
  mat: THREE.MeshStandardMaterial,
  setupMaterial: (m: THREE.Material) => void,
  maxAniso: number,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
): void {
  mat.vertexColors = false
  if (mat.emissive) mat.emissive.setHex(0x000000)
  if (typeof mat.emissiveIntensity === 'number') mat.emissiveIntensity = 0.0
  mat.color.setHex(0xd8ceb8)
  mat.roughness = 0.28
  mat.metalness = 0.0
  mat.envMapIntensity = 0.35
  setupMaterial(mat)
  const texList = [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]
  for (const t of texList) {
    if (!t) continue
    t.anisotropy = Math.min(8, Math.max(1, maxAniso))
    if (!trackedTextures.includes(t)) trackedTextures.push(t)
  }
  ownedMaterials.push(mat)
}

export function scaleUvAttr(geo: THREE.BufferGeometry, su: number, sv: number): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv)
  uv.needsUpdate = true
}

export function createWaterSprayTexture(): THREE.CanvasTexture {
  const w = 96
  const h = 128
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d')!
  g.clearRect(0, 0, w, h)

  // Soft volumetric mist envelope (zero hard jagged triangles or round dots).
  const env = g.createRadialGradient(w * 0.5, h * 0.52, 2, w * 0.5, h * 0.52, w * 0.48)
  env.addColorStop(0.0, 'rgba(244, 252, 255, 0.72)')
  env.addColorStop(0.35, 'rgba(224, 245, 255, 0.42)')
  env.addColorStop(0.70, 'rgba(205, 236, 252, 0.14)')
  env.addColorStop(1.0, 'rgba(205, 236, 252, 0.0)')
  g.fillStyle = env
  g.fillRect(0, 0, w, h)

  // Crisp high-velocity pressurized foam jet core + sparkling water droplet spray.
  const plumes = [
    [0.50, 0.14, 0.04, 0.96, 0.88],
    [0.39, 0.13, 0.14, 0.90, 0.56],
    [0.61, 0.13, 0.12, 0.92, 0.58],
    [0.46, 0.10, 0.06, 0.76, 0.74],
    [0.54, 0.10, 0.08, 0.80, 0.72],
  ] as const
  for (const [cx, hw, y0, y1, a] of plumes) {
    const px = cx * w
    const py = (y0 + y1) * 0.5 * h
    const r = Math.max(hw * w, (y1 - y0) * 0.5 * h)
    const grd = g.createRadialGradient(px, py * 0.92, 1, px, py, r)
    grd.addColorStop(0.0, `rgba(255, 255, 255, ${a})`)
    grd.addColorStop(0.42, `rgba(225, 246, 255, ${(a * 0.62).toFixed(2)})`)
    grd.addColorStop(1.0, 'rgba(204, 238, 255, 0.0)')
    g.fillStyle = grd
    g.save()
    g.translate(px, py)
    g.scale((hw * w) / r, ((y1 - y0) * 0.5 * h) / r)
    g.beginPath()
    g.arc(0, 0, r, 0, Math.PI * 2)
    g.fill()
    g.restore()
  }
  for (let i = 0; i < 34; i++) {
    const s1 = Math.sin(i * 12.9898 + 1.3) * 43758.5453
    const s2 = Math.sin(i * 78.233 + 2.7) * 24634.6345
    const u = s1 - Math.floor(s1)
    const v = s2 - Math.floor(s2)
    const dx = w * (0.14 + u * 0.72)
    const dy = h * (0.08 + v * 0.80)
    const dr = 1.1 + (u * 1.9)
    g.fillStyle = `rgba(255, 255, 255, ${(0.48 + (1.0 - v) * 0.42).toFixed(2)})`
    g.beginPath()
    g.arc(dx, dy, dr, 0, Math.PI * 2)
    g.fill()
  }

  // Soft vertical taper so mist feathers cleanly at base and apex.
  g.globalCompositeOperation = 'destination-in'
  const vert = g.createLinearGradient(0, 0, 0, h)
  vert.addColorStop(0.0, 'rgba(255,255,255,0)')
  vert.addColorStop(0.22, 'rgba(255,255,255,0.92)')
  vert.addColorStop(0.68, 'rgba(255,255,255,0.88)')
  vert.addColorStop(1.0, 'rgba(255,255,255,0)')
  g.fillStyle = vert
  g.fillRect(0, 0, w, h)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createHydrantPuddleTexture(): THREE.CanvasTexture {
  const s = 128
  const canvas = document.createElement('canvas')
  canvas.width = s
  canvas.height = s
  const g = canvas.getContext('2d')!
  const img = g.createImageData(s, s)
  const data = img.data
  const cx = s * 0.5
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (x - cx) / (s * 0.44)
      const dy = (y - cx) / (s * 0.44)
      const ang = Math.atan2(dy, dx)
      const wobble = Math.sin(ang * 3.0 + 0.7) * 0.14 + Math.cos(ang * 5.0 - 1.2) * 0.09 + Math.sin(ang * 8.0 + 2.1) * 0.05
      const r = Math.hypot(dx, dy) + wobble
      const stain = Math.max(0, Math.min(1, (1.0 - r) * 2.4))
      const splash = Math.max(0, Math.sin(x * 0.42 + y * 0.31) * Math.cos(y * 0.53 - x * 0.27))
      const foam = r > 0.12 && r < 0.36 ? splash * (1.0 - Math.abs(r - 0.24) / 0.12) * 0.52 : 0.0
      const i = (y * s + x) * 4
      data[i] = Math.round(14 + foam * 185)
      data[i + 1] = Math.round(22 + foam * 195)
      data[i + 2] = Math.round(32 + foam * 200)
      data[i + 3] = Math.round(Math.max(stain * 0.76, foam * 0.65) * 255)
    }
  }
  g.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

export function attachSprayOpacityShader(mat: THREE.MeshBasicMaterial, cacheKey: string): void {
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.vertexShader = 'attribute float aOpacity;\nvarying float vSprayOpacity;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSprayOpacity = aOpacity;')
    shader.fragmentShader = 'varying float vSprayOpacity;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= vSprayOpacity;\n#include <opaque_fragment>')
  })
}

export interface HydrantPuddlePoolHandle {
  pool: THREE.InstancedMesh
  texture: THREE.CanvasTexture
  setPuddle: (idx: number, x: number, y: number, z: number, scale?: number) => void
  setCount: (count: number) => void
  dispose: () => void
}

export function createHydrantPuddlePool(
  scene: THREE.Scene,
  cap: number,
  setupMaterial: (mat: THREE.Material) => void,
): HydrantPuddlePoolHandle {
  const geo = new THREE.PlaneGeometry(4.6, 4.6)
  geo.rotateX(-Math.PI / 2)
  const tex = createHydrantPuddleTexture()
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex,
    roughness: 0.08,
    metalness: 0.16,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  })
  setupMaterial(mat)
  const pool = createMeshPool(geo, mat, cap, { castShadow: false, receiveShadow: true, scene })
  const tmpMat = new THREE.Matrix4()
  const tmpPos = new THREE.Vector3()
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(1, 1, 1)

  return {
    pool,
    texture: tex,
    setPuddle(idx, x, y, z, scale = 1.0) {
      if (idx >= cap) return
      tmpPos.set(x, y, z)
      tmpScale.set(scale, 1, scale)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      pool.setMatrixAt(idx, tmpMat)
    },
    setCount(count) {
      pool.count = count
      if (count > 0) pool.instanceMatrix.needsUpdate = true
    },
    dispose() {
      scene.remove(pool)
      geo.dispose()
      tex.dispose()
      mat.dispose()
    },
  }
}

export interface PromenadeCurbsHandle {
  pools: THREE.InstancedMesh[]
  dispose: () => void
}

export function createPromenadeCurbs(
  scene: THREE.Scene,
  sidewalkTex: PbrTextureSet,
  setupMaterial: (mat: THREE.Material) => void,
  ownedMaterials: THREE.Material[],
): PromenadeCurbsHandle {
  // PBR-textured chamfered concrete curbs matching Blood sidewalk edge (-9.20 / +9.20).
  const curbGeo = new THREE.BoxGeometry(0.26, 0.095, 186.0)
  scaleUvAttr(curbGeo, 0.45, 42.0)
  const curbMat = new THREE.MeshStandardMaterial({
    color: '#d4ccbe',
    map: sidewalkTex.map,
    normalMap: sidewalkTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: sidewalkTex.armMap,
    aoMap: sidewalkTex.armMap,
    aoMapIntensity: 0.25,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.28,
  })
  setupMaterial(curbMat)
  ownedMaterials.push(curbMat)
  const curbPool = createMeshPool(curbGeo, curbMat, 2, { castShadow: false, receiveShadow: true, scene })
  curbPool.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-9.20, 0.044, 0.0))
  curbPool.setMatrixAt(1, new THREE.Matrix4().makeTranslation(9.20, 0.044, 0.0))
  curbPool.count = 2
  curbPool.instanceMatrix.needsUpdate = true

  return {
    pools: [curbPool],
    dispose() {
      scene.remove(curbPool)
      curbGeo.dispose()
    },
  }
}
