import * as THREE from 'three'

export interface LocalLightSource {
  x: number
  y: number
  z: number
  color: THREE.ColorRepresentation
  intensity: number
  distance: number
  decay?: number
}

export interface LocalLightManager {
  readonly lights: readonly THREE.PointLight[]
  setMaxActive: (n: number) => void
  update: (focusPos: THREE.Vector3, sources: readonly LocalLightSource[]) => void
  dispose: () => void
}

export interface GroundLightPoolHandle {
  mesh: THREE.InstancedMesh
  setLightPool: (
    idx: number,
    x: number,
    y: number,
    z: number,
    radius: number,
    color: THREE.ColorRepresentation,
    intensity: number,
  ) => void
  setCount: (n: number) => void
  dispose: () => void
}

export function createLocalLightManager(
  scene: THREE.Scene,
  maxLights = 6,
): LocalLightManager {
  const count = Math.max(0, maxLights)
  let activeCap = count
  const lights: THREE.PointLight[] = []
  const bestIdx = new Int32Array(count)
  const bestScore = new Float64Array(count)

  for (let i = 0; i < count; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 0.001, 2)
    light.castShadow = false
    light.position.set(0, -1000, 0)
    light.visible = true
    light.name = `local_pool_light_${i}`
    scene.add(light)
    lights.push(light)
  }

  const setMaxActive = (n: number): void => {
    activeCap = Math.max(0, Math.min(count, Math.floor(n)))
    for (let k = 0; k < count; k++) {
      const enabled = k < activeCap
      lights[k].visible = enabled
      if (!enabled) {
        lights[k].intensity = 0
        lights[k].distance = 0.001
        lights[k].position.set(0, -1000, 0)
      }
    }
  }

  const update = (
    focusPos: THREE.Vector3,
    sources: readonly LocalLightSource[],
  ): void => {
    for (let k = 0; k < activeCap; k++) {
      bestIdx[k] = -1
      bestScore[k] = 0
    }

    for (let i = 0; i < sources.length; i++) {
      const s = sources[i]
      if (s.intensity <= 0.001 || s.distance <= 0.001) continue
      const dx = s.x - focusPos.x
      const dy = s.y - focusPos.y
      const dz = s.z - focusPos.z
      const distSq = dx * dx + dy * dy + dz * dz
      const score = s.intensity / (distSq + 1.0)

      let minSlot = 0
      let minVal = bestScore[0]
      for (let k = 1; k < activeCap; k++) {
        if (bestScore[k] < minVal) {
          minVal = bestScore[k]
          minSlot = k
        }
      }
      if (activeCap > 0 && score > minVal) {
        bestIdx[minSlot] = i
        bestScore[minSlot] = score
      }
    }

    // Never toggle light.visible here so NUM_POINT_LIGHTS stays constant and avoids shader recompiles.
    for (let k = 0; k < activeCap; k++) {
      const light = lights[k]
      const srcIdx = bestIdx[k]
      if (srcIdx < 0) {
        light.intensity = 0
        light.distance = 0.001
        light.position.set(0, -1000, 0)
        continue
      }
      const s = sources[srcIdx]
      light.position.set(s.x, s.y, s.z)
      light.color.set(s.color)
      light.intensity = s.intensity
      light.distance = s.distance
      light.decay = s.decay ?? 2
    }
  }

  const dispose = (): void => {
    for (let i = 0; i < lights.length; i++) {
      lights[i].parent?.remove(lights[i])
    }
  }

  return { lights, setMaxActive, update, dispose }
}

const _poolPos = new THREE.Vector3()
const _poolQuat = new THREE.Quaternion()
const _poolScale = new THREE.Vector3()
const _poolMat = new THREE.Matrix4()
const _poolColor = new THREE.Color()

function createRadialGlowTexture(size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const half = size * 0.5
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half)
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)')
  grad.addColorStop(0.28, 'rgba(255,255,255,0.62)')
  grad.addColorStop(0.62, 'rgba(255,255,255,0.18)')
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

export function createGroundLightPool(
  maxInstances: number,
  scene?: THREE.Scene,
): GroundLightPoolHandle {
  const geo = new THREE.PlaneGeometry(2, 2)
  geo.rotateX(-Math.PI / 2)
  const tex = createRadialGlowTexture(128)

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    toneMapped: true,
  })

  const mesh = new THREE.InstancedMesh(geo, mat, maxInstances)
  mesh.count = 0
  if (maxInstances > 0) mesh.setColorAt(0, _poolColor.setHex(0xffffff))
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  mesh.userData.skipAov = true
  scene?.add(mesh)

  const setLightPool = (
    idx: number,
    x: number,
    y: number,
    z: number,
    radius: number,
    color: THREE.ColorRepresentation,
    intensity: number,
  ): void => {
    if (idx < 0 || idx >= maxInstances) return
    _poolPos.set(x, y, z)
    _poolScale.set(radius, 1, radius)
    _poolMat.compose(_poolPos, _poolQuat, _poolScale)
    mesh.setMatrixAt(idx, _poolMat)
    _poolColor.set(color).multiplyScalar(Math.max(0, intensity))
    mesh.setColorAt(idx, _poolColor)
  }

  const setCount = (n: number): void => {
    const clamped = Math.max(0, Math.min(maxInstances, n))
    mesh.count = clamped
    mesh.visible = clamped > 0
    if (clamped > 0) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }

  const dispose = (): void => {
    mesh.parent?.remove(mesh)
    geo.dispose()
    mat.dispose()
    tex.dispose()
  }

  return { mesh, setLightPool, setCount, dispose }
}
