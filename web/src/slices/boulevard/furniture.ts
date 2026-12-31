import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE } from '../../engine/abi'
import { createGroundLightPool, type LocalLightSource } from '../../engine/local-lights'
import {
  composeInstanceMatrix, createMeshPool,
  disposeGltfGeometriesOnly, extractGltfPoolsPreserveMaps,
  extractLod1PoolsSharingMaterials, flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { InstanceHandler, SliceContext } from '../../engine/slice'
import { MESH_BENCH, MESH_BOLLARD, MESH_PAVILION } from '../world-abi'
import { normalizeUnlitGlobeMat, setPoolsShadow } from './dressing'

const CAP_PAVILION = 4
const CAP_BENCH = 8
const CAP_BOLLARD = 14
const PAV_LIGHT_HEX = 0xffcf84
const PAV_LIGHT_Y = 2.35
const PAV_LIGHT_INTENSITY = 20
const PAV_LIGHT_DIST = 14
const PAV_POOL_RADIUS = 5.4
const PAV_POOL_INTENSITY = 0.68

export interface BoulevardFurnitureHandle {
  handlers: ReadonlyArray<readonly [number, InstanceHandler]>
  trackedTextures: THREE.Texture[]
  activeLightSources: LocalLightSource[]
  activeLightCount: () => number
  beginFrame: (nightFade: number) => void
  endFrame: () => void
  applyQuality: (tier: QualityTier) => void
  dispose: () => void
}

export async function createBoulevardFurniture(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<BoulevardFurnitureHandle> {
  const { scene, camera, setupMaterial, maxAniso } = ctx
  const [pavGltf, pavLod1Gltf, benchGltf, bollardGltf] = await Promise.all([
    gltfLoader.loadAsync('./assets/deco_pavilion.glb'),
    gltfLoader.loadAsync('./assets/deco_pavilion_lod1.glb'),
    gltfLoader.loadAsync('./assets/coastal_bench.glb'),
    gltfLoader.loadAsync('./assets/coastal_bollard.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const ownedMaterials: THREE.Material[] = []

  const pavBodyPools = Array.from(extractGltfPoolsPreserveMaps(pavGltf.scene, CAP_PAVILION, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    nameFilter: (name) => name.startsWith('pavilion_body') || name.startsWith('pavilion_trim'),
  }).values())
  let pavLanternOffMat: THREE.MeshStandardMaterial | null = null
  let pavLanternGeo: THREE.BufferGeometry | null = null
  pavGltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj.name.startsWith('pavilion_lantern')) {
      pavLanternOffMat = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.MeshStandardMaterial
      const cloned = obj.geometry.clone()
      cloned.applyMatrix4(obj.matrixWorld)
      pavLanternGeo = cloned
    }
  })
  if (pavBodyPools.length === 0 || !pavLanternOffMat || !pavLanternGeo) {
    throw new Error("Missing expected meshes 'pavilion_body'/'pavilion_trim'/'pavilion_lantern' in deco_pavilion.glb")
  }
  const offTyped = pavLanternOffMat as THREE.MeshStandardMaterial
  normalizeUnlitGlobeMat(offTyped, setupMaterial, maxAniso, trackedTextures, ownedMaterials)

  const pavLanternLitMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  ownedMaterials.push(pavLanternLitMat)
  const pavLanternOffPool = createMeshPool(pavLanternGeo, offTyped, CAP_PAVILION, { castShadow: false, receiveShadow: true, scene })
  const pavLanternLitPool = createMeshPool((pavLanternGeo as THREE.BufferGeometry).clone(), pavLanternLitMat, CAP_PAVILION, { castShadow: false, receiveShadow: false, scene })
  disposeGltfGeometriesOnly(pavGltf.scene)
  let pavLanternLod1Geo: THREE.BufferGeometry | null = null
  pavLod1Gltf.scene.updateMatrixWorld(true)
  pavLod1Gltf.scene.traverse((obj) => {
    if (!pavLanternLod1Geo && obj instanceof THREE.Mesh && obj.name.replace(/\.\d+$/, '').startsWith('pavilion_lantern')) {
      const geo = obj.geometry.clone()
      geo.applyMatrix4(obj.matrixWorld)
      pavLanternLod1Geo = geo
    }
  })
  const pavBodyLod1Pools = extractLod1PoolsSharingMaterials(pavLod1Gltf.scene, CAP_PAVILION, scene, pavBodyPools, { nameSuffix: '_lod1' })
  const pavLanternOffLod1Pool = createMeshPool(pavLanternLod1Geo ?? pavLanternGeo, offTyped, CAP_PAVILION, { castShadow: false, receiveShadow: true, scene })
  const pavLanternLitLod1Pool = createMeshPool(pavLanternLod1Geo ?? pavLanternGeo, pavLanternLitMat, CAP_PAVILION, { castShadow: false, receiveShadow: false, scene })

  const benchPools = Array.from(extractGltfPoolsPreserveMaps(benchGltf.scene, CAP_BENCH, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
  }).values())
  disposeGltfGeometriesOnly(benchGltf.scene)

  const bollardPools = Array.from(extractGltfPoolsPreserveMaps(bollardGltf.scene, CAP_BOLLARD, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
  }).values())
  disposeGltfGeometriesOnly(bollardGltf.scene)

  const pavGroundPools = createGroundLightPool(3, scene)
  const pavLightSources: LocalLightSource[] = Array.from({ length: 3 }, () => ({
    x: 0, y: 0, z: 0, color: PAV_LIGHT_HEX, intensity: 0, distance: PAV_LIGHT_DIST, decay: 1.7,
  }))

  const allPools: THREE.InstancedMesh[] = [
    ...pavBodyPools, ...pavBodyLod1Pools, pavLanternOffPool, pavLanternLitPool,
    pavLanternOffLod1Pool, pavLanternLitLod1Pool, ...benchPools, ...bollardPools,
  ]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color()
  const lanternOnColor = new THREE.Color().setRGB(3.4, 2.05, 0.96)
  tmpColor.setRGB(1, 1, 1)
  pavLanternLitPool.setColorAt(0, tmpColor)
  pavLanternLitLod1Pool.setColorAt(0, tmpColor)

  let pavHi = 0, pavLo = 0, pavLitHi = 0, pavLitLo = 0, pavOffHi = 0, pavOffLo = 0
  let benchCount = 0, bollardCount = 0, currentNightFade = 1.0, lodDistSq = 55 * 55
  const isFar = (x: number, z: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z
    return dx * dx + dz * dz > lodDistSq
  }
  for (const p of [...benchPools, ...bollardPools]) p.setColorAt(0, tmpColor)

  const handlePavilion: InstanceHandler = (buf, o) => {
    const lx = buf[o + 1], ly = buf[o + 2], lz = buf[o + 3], far = isFar(lx, lz)
    const idx = far ? pavLo : pavHi
    if (idx >= CAP_PAVILION) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const isLit = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0
    const bodies = far ? pavBodyLod1Pools : pavBodyPools
    for (let i = 0; i < bodies.length; i++) bodies[i].setMatrixAt(idx, tmpMat)
    const litIdx = pavLitHi + pavLitLo
    if (isLit && currentNightFade > 0.01) {
      lanternOnColor.setRGB(3.6 * currentNightFade, 2.2 * currentNightFade, 1.05 * currentNightFade)
      if (far) { pavLanternLitLod1Pool.setMatrixAt(pavLitLo, tmpMat); pavLanternLitLod1Pool.setColorAt(pavLitLo++, lanternOnColor) }
      else { pavLanternLitPool.setMatrixAt(pavLitHi, tmpMat); pavLanternLitPool.setColorAt(pavLitHi++, lanternOnColor) }
      if (litIdx < 3) {
        const src = pavLightSources[litIdx]
        src.x = lx; src.y = ly + PAV_LIGHT_Y; src.z = lz; src.intensity = PAV_LIGHT_INTENSITY * currentNightFade
        pavGroundPools.setLightPool(litIdx, lx, 0.145, lz, PAV_POOL_RADIUS, PAV_LIGHT_HEX, PAV_POOL_INTENSITY * currentNightFade)
      }
    } else if (far) {
      pavLanternOffLod1Pool.setMatrixAt(pavOffLo++, tmpMat)
    } else {
      pavLanternOffPool.setMatrixAt(pavOffHi++, tmpMat)
    }
    if (far) pavLo++; else pavHi++
  }

  const handleBench: InstanceHandler = (buf, o) => {
    if (benchCount >= CAP_BENCH) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    for (let i = 0; i < benchPools.length; i++) {
      benchPools[i].setMatrixAt(benchCount, tmpMat)
      benchPools[i].setColorAt(benchCount, tmpColor)
    }
    benchCount++
  }

  const handleBollard: InstanceHandler = (buf, o) => {
    if (bollardCount >= CAP_BOLLARD) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    for (let i = 0; i < bollardPools.length; i++) {
      bollardPools[i].setMatrixAt(bollardCount, tmpMat)
      bollardPools[i].setColorAt(bollardCount, tmpColor)
    }
    bollardCount++
  }

  return {
    handlers: [
      [MESH_PAVILION, handlePavilion],
      [MESH_BENCH, handleBench],
      [MESH_BOLLARD, handleBollard],
    ],
    trackedTextures,
    activeLightSources: pavLightSources,
    activeLightCount: () => Math.min(pavLitHi + pavLitLo, 3),
    beginFrame(nightFade: number) {
      currentNightFade = Math.max(0, Math.min(1, nightFade))
      pavHi = 0; pavLo = 0; pavLitHi = 0; pavLitLo = 0; pavOffHi = 0; pavOffLo = 0; benchCount = 0; bollardCount = 0
      for (let i = 0; i < 3; i++) pavLightSources[i].intensity = 0
    },
    endFrame() {
      for (let i = 0; i < pavBodyPools.length; i++) pavBodyPools[i].count = pavHi
      for (let i = 0; i < pavBodyLod1Pools.length; i++) pavBodyLod1Pools[i].count = pavLo
      pavLanternOffPool.count = pavOffHi
      pavLanternLitPool.count = pavLitHi
      pavLanternOffLod1Pool.count = pavOffLo
      pavLanternLitLod1Pool.count = pavLitLo
      for (let i = 0; i < benchPools.length; i++) benchPools[i].count = benchCount
      for (let i = 0; i < bollardPools.length; i++) bollardPools[i].count = bollardCount
      pavGroundPools.setCount(Math.min(pavLitHi + pavLitLo, 3))
      flushMeshPools(allPools)
    },
    applyQuality(tier) {
      lodDistSq = tier === 'medium' ? 185 * 185 : 220 * 220
      for (let i = 0; i < pavBodyPools.length; i++) {
        pavBodyPools[i].castShadow = tier === 'high'
        pavBodyPools[i].receiveShadow = true
      }
      setPoolsShadow(benchPools, tier === 'high', true)
      setPoolsShadow(bollardPools, false, true)
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>()
      for (let i = 0; i < allPools.length; i++) {
        scene.remove(allPools[i])
        if (!disposedGeos.has(allPools[i].geometry)) { disposedGeos.add(allPools[i].geometry); allPools[i].geometry.dispose() }
      }
      for (let i = 0; i < ownedMaterials.length; i++) ownedMaterials[i].dispose()
      for (let i = 0; i < trackedTextures.length; i++) trackedTextures[i].dispose()
      pavGroundPools.dispose()
    },
  }
}
