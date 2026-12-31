import * as THREE from 'three'

export interface DecalPoolOptions {
  maxInstances: number
  texture?: THREE.Texture
  color?: THREE.ColorRepresentation
  roughness?: number
  metalness?: number
  opacity?: number
  polygonOffsetFactor?: number
  envMapIntensity?: number
  scene?: THREE.Scene
}

export interface DecalPoolHandle {
  mesh: THREE.InstancedMesh
  setInstance: (idx: number, x: number, y: number, z: number, yaw: number, width: number, length: number, color?: THREE.Color, pitch?: number, roll?: number) => void
  setCount: (n: number) => void
  dispose: () => void
}

export interface ContactShadowPoolHandle {
  mesh: THREE.InstancedMesh
  setShadow: (idx: number, x: number, y: number, z: number, yaw: number, width: number, length: number, alpha: number) => void
  setCount: (n: number) => void
  dispose: () => void
}

const _pos = new THREE.Vector3()
const _euler = new THREE.Euler()
const _quat = new THREE.Quaternion()
const _scale = new THREE.Vector3()
const _mat = new THREE.Matrix4()
const _shadowColor = new THREE.Color()

function flushPool(mesh: THREE.InstancedMesh, maxInstances: number, n: number): void {
  const clamped = Math.max(0, Math.min(maxInstances, n))
  mesh.count = clamped
  mesh.visible = clamped > 0
  if (clamped > 0) {
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
}

export function createDecalPool(opts: DecalPoolOptions): DecalPoolHandle {
  const geo = new THREE.PlaneGeometry(1, 1)
  geo.rotateX(-Math.PI / 2)
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    map: opts.texture ?? null,
    roughness: opts.roughness ?? 0.8,
    metalness: opts.metalness ?? 0.0,
    opacity: opts.opacity ?? 1.0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? -2,
    polygonOffsetUnits: -2,
    envMapIntensity: opts.envMapIntensity ?? 1.0,
  })
  const mesh = new THREE.InstancedMesh(geo, mat, opts.maxInstances)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.castShadow = false
  mesh.userData.isDecal = true
  opts.scene?.add(mesh)

  const setInstance = (idx: number, x: number, y: number, z: number, yaw: number, width: number, length: number, color?: THREE.Color, pitch = 0, roll = 0): void => {
    if (idx < 0 || idx >= opts.maxInstances) return
    _pos.set(x, y, z)
    _euler.set(pitch, yaw, roll, 'YXZ')
    _quat.setFromEuler(_euler)
    _scale.set(width, 1, length)
    mesh.setMatrixAt(idx, _mat.compose(_pos, _quat, _scale))
    if (color) mesh.setColorAt(idx, color)
  }

  return {
    mesh,
    setInstance,
    setCount: (n) => flushPool(mesh, opts.maxInstances, n),
    dispose: () => {
      mesh.parent?.remove(mesh)
      geo.dispose()
      mat.dispose()
    },
  }
}

function makeCanvasTexture(size: number, pixelFn: (nx: number, ny: number, data: Uint8ClampedArray, p: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const data = img.data
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1
    for (let x = 0; x < size; x++) {
      pixelFn((x / (size - 1)) * 2 - 1, ny, data, (y * size + x) * 4)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

export function createProceduralPuddleTexture(size = 128): THREE.CanvasTexture {
  return makeCanvasTexture(size, (nx, ny, data, p) => {
    const r = Math.hypot(nx, ny)
    const angle = Math.atan2(ny, nx)
    const edge = 0.72 + 0.16 * Math.sin(angle * 3.0 + 0.5) + 0.09 * Math.cos(angle * 5.0 - 1.1) + 0.05 * Math.sin(nx * 6.0 + ny * 5.0)
    const t = Math.max(0, Math.min(1, (edge - r) / 0.28))
    data[p] = 255
    data[p + 1] = 255
    data[p + 2] = 255
    data[p + 3] = Math.round(t * t * (3 - 2 * t) * 255)
  })
}

export function createContactShadowPool(maxInstances: number, scene?: THREE.Scene): ContactShadowPoolHandle {
  const geo = new THREE.PlaneGeometry(1, 1)
  geo.rotateX(-Math.PI / 2)
  const tex = makeCanvasTexture(128, (nx, ny, data, p) => {
    // Smooth elliptical ground contact AO (no hard corners, zero bright blue sRGB mismatch).
    const dist = Math.hypot(nx * 1.08, ny * 1.02)
    const t = Math.max(0, Math.min(1, 1 - dist / 0.96))
    const falloff = t * t * (3 - 2 * t)
    data[p] = 5
    data[p + 1] = 6
    data[p + 2] = 9
    data[p + 3] = Math.round(falloff * 175)
  })
  tex.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color: 0xffffff,
    blending: THREE.NormalBlending,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const mesh = new THREE.InstancedMesh(geo, mat, maxInstances)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = -1
  mesh.userData.skipAov = true
  scene?.add(mesh)

  const setShadow = (idx: number, x: number, y: number, z: number, yaw: number, width: number, length: number, alpha: number): void => {
    if (idx < 0 || idx >= maxInstances) return
    _pos.set(x, y, z)
    _euler.set(0, yaw, 0, 'YXZ')
    _quat.setFromEuler(_euler)
    _scale.set(width, 1, length)
    mesh.setMatrixAt(idx, _mat.compose(_pos, _quat, _scale))
    const a = Math.max(0, Math.min(1, alpha))
    _shadowColor.setRGB(a, a, a)
    mesh.setColorAt(idx, _shadowColor)
  }

  return {
    mesh,
    setShadow,
    setCount: (n) => flushPool(mesh, maxInstances, n),
    dispose: () => {
      mesh.parent?.remove(mesh)
      geo.dispose()
      mat.dispose()
      tex.dispose()
    },
  }
}
