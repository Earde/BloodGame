import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE, FLAG_SHINY } from '../../engine/abi'
import { createGroundLightPool, createLocalLightManager, type LocalLightSource } from '../../engine/local-lights'
import { loadPbrSet } from '../../engine/materials'
import {
  collectMaterialTextures, composeInstanceMatrix, createMeshPool,
  disposeGltfGeometriesOnly, extractGltfPools, extractGltfPoolsPreserveMaps,
  extractLod1PoolsSharingMaterials, flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { applyStylizedFoliagePatch, applyWorldWeatheringPatch, type StylizedFoliageHandle } from '../../engine/surface-patches'
import { sampleWestParkHeight } from '../../engine/water'
import type { SimTelemetry } from '../../engine/wasm'
import { MESH_HYDRANT, MESH_PALM, MESH_SEAWALL, MESH_SIDEWALK, MESH_STREETLAMP, MESH_WATER_SPRAY } from '../world-abi'
import {
  attachSprayOpacityShader, createHydrantPuddlePool, createPromenadeCurbs,
  createWaterSprayTexture, normalizeUnlitGlobeMat, setPoolsShadow,
} from './dressing'
import { createBoulevardFurniture } from './furniture'

const FIXED_DT_SEC = 0.016
const CAP_SIDEWALK = 4
const CAP_SEAWALL = 32
const CAP_PALM = 18
const CAP_LAMP = 12
const CAP_HYDRANT = 8
const CAP_SPRAY = 64

const SIDEWALK_REPEAT_X = 4
const SIDEWALK_REPEAT_Z = 48

// Deterministic hillside & shoreline grove reusing palm_tree.glb (0 extra VRAM, cached static matrices).
// Clears Vice Lockup 04 roofline & Art Deco hotel/tower footprints (pruned overlapping slots).
const BG_PALM_SLOTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-30.5, 4.0, 0.96, 0.8], [-52.0, -68.0, 0.98, 2.9], [-56.0, 18.0, 1.14, 1.2], [-64.0, -28.0, 1.18, 4.7],
  [-38.0, -82.0, 1.02, 5.8], [28.5, -102.0, 0.96, 1.1], [-29.5, -104.0, 1.06, 3.8], [31.5, -122.0, 0.94, 2.2],
  [-34.0, -130.0, 1.10, 0.4], [-68.0, 46.0, 1.12, 5.1], [-62.0, 74.0, 1.15, 3.0], [-74.0, 6.0, 1.20, 4.4],
  [-78.0, -54.0, 1.18, 0.9], [-84.0, -88.0, 1.12, 2.6], [-48.0, -112.0, 1.08, 5.4], [-62.0, -122.0, 1.16, 1.5],
  [34.0, -142.0, 1.02, 3.7], [-42.0, -152.0, 1.10, 4.9], [29.0, -162.0, 0.98, 0.3], [-58.0, 32.0, 1.08, 2.1],
  [-70.0, -14.0, 1.14, 5.6], [-88.0, -32.0, 1.22, 1.3], [-52.0, 88.0, 1.02, 4.2], [30.0, -88.0, 0.94, 3.5],
]

const LAMP_LIGHT_HEX = 0xffc97a
const LAMP_LIGHT_HEIGHT = 4.35
const LAMP_LIGHT_INTENSITY = 14
const LAMP_LIGHT_DISTANCE = 18
const LAMP_LIGHT_DECAY = 1.6
const LAMP_POOL_RADIUS = 5.4
const LAMP_POOL_INTENSITY = 0.55
const LAMP_MAX_GROUND_POOLS = 8
const SHARED_LIGHT_SLOTS = 11 // 8 lamps + 3 pavilions feeding 1 shared LocalLightManager.

export async function createBoulevardSlice(
  ctx: SliceContext,
  texLoader: THREE.TextureLoader,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const { scene, camera, setupMaterial, maxAniso } = ctx
  const [sidewalkTex, lampGltf, lampLod1Gltf, hydrantGltf, hydrantLod1Gltf, palmGltf, palmLod1Gltf, seawallGltf, furniture] = await Promise.all([
    loadPbrSet(texLoader, './assets/textures/concrete_tiles_02', 'concrete_tiles_02', SIDEWALK_REPEAT_X, SIDEWALK_REPEAT_Z, maxAniso),
    gltfLoader.loadAsync('./assets/streetlamp.glb'),
    gltfLoader.loadAsync('./assets/streetlamp_lod1.glb'),
    gltfLoader.loadAsync('./assets/fire_hydrant.glb'),
    gltfLoader.loadAsync('./assets/fire_hydrant_lod1.glb'),
    gltfLoader.loadAsync('./assets/palm_tree.glb'),
    gltfLoader.loadAsync('./assets/palm_tree_lod1.glb'),
    gltfLoader.loadAsync('./assets/seawall_segment.glb'),
    createBoulevardFurniture(ctx, gltfLoader),
  ])

  // localTrackedTextures owned/disposed here; furniture.trackedTextures owned/disposed in furniture.ts.
  const localTrackedTextures: THREE.Texture[] = [sidewalkTex.map, sidewalkTex.normalMap, sidewalkTex.armMap]
  const ownedMaterials: THREE.Material[] = []

  const sidewalkGeo = new THREE.BoxGeometry(1, 1, 1)
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: sidewalkTex.map,
    normalMap: sidewalkTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: sidewalkTex.armMap,
    aoMap: sidewalkTex.armMap,
    aoMapIntensity: 0.25,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.34,
  })
  setupMaterial(sidewalkMat)
  chainOnBeforeCompile(sidewalkMat, 'boulevard-sidewalk-lift-v4', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb = clamp(diffuseColor.rgb * vec3(2.22, 2.12, 1.94) + vec3(0.072, 0.058, 0.036), vec3(0.0), vec3(0.86));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      float swVar = sin(vMapUv.x * 11.0 + vMapUv.y * 7.0) * 0.5 + 0.5;
      roughnessFactor = clamp(roughnessFactor * mix(0.76, 1.04, swVar), 0.58, 0.94);`)
  })
  applyWorldWeatheringPatch(sidewalkMat, {
    grimeHeight: 0.25, grimeStrength: 0.14, sunBleachStrength: 0.14,
    macroScale: 0.09, macroStrength: 0.14, cacheKey: 'boulevard-sidewalk-weather-v3',
  })
  ownedMaterials.push(sidewalkMat)
  const sidewalkPool = createMeshPool(sidewalkGeo, sidewalkMat, CAP_SIDEWALK, { receiveShadow: true, scene })
  const dressing = createPromenadeCurbs(scene, sidewalkTex, setupMaterial, ownedMaterials)

  const seawallPools = Array.from(extractGltfPoolsPreserveMaps(seawallGltf.scene, CAP_SEAWALL, false, true, {
    ctx, trackedTextures: localTrackedTextures, ownedMaterials, vertexColors: false,
  }).values())
  disposeGltfGeometriesOnly(seawallGltf.scene)

  let foliageHandle: StylizedFoliageHandle | null = null
  const palmPools = Array.from(extractGltfPoolsPreserveMaps(palmGltf.scene, CAP_PALM, true, true, {
    ctx, trackedTextures: localTrackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (name === 'palm_fronds' && (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) {
        mat.side = THREE.DoubleSide
        foliageHandle = applyStylizedFoliagePatch(mat, {
          canopyCenter: new THREE.Vector3(0, 6.8, 0), domeBlend: 0.0,
          swayAmp: 0.16, swayFreq: 1.4, translucency: 0.44, cacheKey: 'boulevard-palm-fronds-v1',
        })
      }
    },
  }).values())
  disposeGltfGeometriesOnly(palmGltf.scene)
  const palmLod1Pools = extractLod1PoolsSharingMaterials(palmLod1Gltf.scene, CAP_PALM, scene, palmPools, { nameSuffix: '_lod1' })
  // Non-shadow-casting distant hillside grove sharing palmLod1Pools geometry/material (0 extra VRAM, cuts bg tris massively).
  const bgPalmPools = palmLod1Pools.map((src) => createMeshPool(src.geometry, Array.isArray(src.material) ? src.material[0] : src.material, BG_PALM_SLOTS.length, { castShadow: false, receiveShadow: true, scene }))

  let lampPoleMat: THREE.MeshStandardMaterial | null = null
  let lampGlobeOffMat: THREE.MeshStandardMaterial | null = null
  let lampGlobeGeo: THREE.BufferGeometry | null = null
  lampGltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const m = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.MeshStandardMaterial
    if (obj.name === 'lamp_pole') lampPoleMat = m
    if (obj.name === 'lamp_globe') { lampGlobeOffMat = m; lampGlobeGeo = obj.geometry.clone() }
  })
  if (!lampPoleMat || !lampGlobeOffMat || !lampGlobeGeo) {
    throw new Error("Missing expected meshes 'lamp_pole'/'lamp_globe' in streetlamp.glb")
  }
  const poleMatTyped = lampPoleMat as THREE.MeshStandardMaterial
  poleMatTyped.vertexColors = false
  setupMaterial(poleMatTyped)
  collectMaterialTextures(poleMatTyped, maxAniso, localTrackedTextures)
  ownedMaterials.push(poleMatTyped)

  const globeOffTyped = lampGlobeOffMat as THREE.MeshStandardMaterial
  normalizeUnlitGlobeMat(globeOffTyped, setupMaterial, maxAniso, localTrackedTextures, ownedMaterials)

  const lampGlobeLitMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  ownedMaterials.push(lampGlobeLitMat)
  const lampMap = extractGltfPools(lampGltf.scene, {
    lamp_pole: { material: poleMatTyped, castShadow: true, receiveShadow: true },
    lamp_globe: { material: globeOffTyped, castShadow: false, receiveShadow: true },
  }, CAP_LAMP, scene)
  disposeGltfGeometriesOnly(lampGltf.scene)
  const lampPolePool = lampMap.get('lamp_pole')!
  const lampGlobeOffPool = lampMap.get('lamp_globe')!
  const lampGlobeLitPool = createMeshPool(lampGlobeGeo, lampGlobeLitMat, CAP_LAMP, { castShadow: false, receiveShadow: false, scene })
  const lampLod1Built = extractLod1PoolsSharingMaterials(lampLod1Gltf.scene, CAP_LAMP, scene, [lampPolePool, lampGlobeOffPool], { nameSuffix: '_lod1' })
  const lampPoleLod1Pool = lampLod1Built.find((p) => p.name.startsWith('lamp_pole')) ?? lampPolePool
  const lampGlobeOffLod1Pool = lampLod1Built.find((p) => p.name.startsWith('lamp_globe')) ?? lampGlobeOffPool
  const lampGlobeLitLod1Pool = createMeshPool(lampGlobeOffLod1Pool.geometry, lampGlobeLitMat, CAP_LAMP, { castShadow: false, receiveShadow: false, scene })
  const lampShadowPools = [lampPolePool]

  const hydrantMap = extractGltfPoolsPreserveMaps(hydrantGltf.scene, CAP_HYDRANT, false, true, {
    ctx, trackedTextures: localTrackedTextures, ownedMaterials, vertexColors: false,
  })
  disposeGltfGeometriesOnly(hydrantGltf.scene)
  const hydrantBodyPools: THREE.InstancedMesh[] = []
  const hydrantBonnetPools: THREE.InstancedMesh[] = []
  for (const [k, pool] of hydrantMap.entries()) {
    if (k.startsWith('hydrant_bonnet')) hydrantBonnetPools.push(pool)
    else hydrantBodyPools.push(pool)
  }
  const hydrantPools: THREE.InstancedMesh[] = [...hydrantBodyPools, ...hydrantBonnetPools]
  const hydrantLod1Pools = extractLod1PoolsSharingMaterials(hydrantLod1Gltf.scene, CAP_HYDRANT, scene, hydrantPools, { nameSuffix: '_lod1' })
  const hydrantBodyLod1Pools = hydrantLod1Pools.filter((p) => !p.name.startsWith('hydrant_bonnet'))
  const hydrantBonnetLod1Pools = hydrantLod1Pools.filter((p) => p.name.startsWith('hydrant_bonnet'))
  const hydrantPuddles = createHydrantPuddlePool(scene, CAP_HYDRANT, setupMaterial)
  localTrackedTextures.push(hydrantPuddles.texture)

  // ONE shared LocalLightManager across streetlamps + pavilions (med=2, high=3 total).
  const sharedLightManager = createLocalLightManager(scene, 3)
  const lampGroundPools = createGroundLightPool(LAMP_MAX_GROUND_POOLS, scene)
  const sharedLightSources: LocalLightSource[] = Array.from({ length: SHARED_LIGHT_SLOTS }, () => ({
    x: 0, y: 0, z: 0, color: LAMP_LIGHT_HEX, intensity: 0, distance: LAMP_LIGHT_DISTANCE, decay: LAMP_LIGHT_DECAY,
  }))

  const sprayTex = createWaterSprayTexture()
  localTrackedTextures.push(sprayTex)
  const sprayGeo = new THREE.PlaneGeometry(0.42, 1.25)
  const sprayOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SPRAY), 1)
  sprayGeo.setAttribute('aOpacity', sprayOpacityAttr)
  const sprayMat = new THREE.MeshBasicMaterial({
    map: sprayTex, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.92, side: THREE.DoubleSide,
  })
  attachSprayOpacityShader(sprayMat, 'boulevard-water-spray-v3')
  ownedMaterials.push(sprayMat)
  const sprayPool = createMeshPool(sprayGeo, sprayMat, CAP_SPRAY, { scene })

  const allPools: THREE.InstancedMesh[] = [
    sidewalkPool, ...seawallPools, ...palmPools, ...palmLod1Pools, ...bgPalmPools,
    lampPolePool, lampGlobeOffPool, lampGlobeLitPool, lampPoleLod1Pool, lampGlobeOffLod1Pool, lampGlobeLitLod1Pool,
    ...hydrantPools, ...hydrantLod1Pools, sprayPool,
  ]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color(), focusPos = new THREE.Vector3()
  const globeColorOn = new THREE.Color().setRGB(3.6, 2.2, 1.05)
  tmpColor.setRGB(1, 1, 1)
  lampGlobeLitPool.setColorAt(0, tmpColor)
  lampGlobeLitLod1Pool.setColorAt(0, tmpColor)
  sprayPool.setColorAt(0, tmpColor)

  // Cache static hillside palm matrices once on init (zero per-frame compose/upload).
  for (let i = 0; i < BG_PALM_SLOTS.length; i++) {
    const [bx, bz, bs, byaw] = BG_PALM_SLOTS[i]
    const by = bx >= -24.4 ? -0.10 : sampleWestParkHeight(bx, bz) - 0.16
    tmpPos.set(bx, by, bz)
    tmpEuler.set(0, byaw, 0)
    tmpQuat.setFromEuler(tmpEuler)
    tmpScale.set(bs, bs, bs)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    const tint = 0.88 + (i % 4) * 0.05
    tmpColor.setRGB(tint * 0.96, tint, tint * 0.92, THREE.SRGBColorSpace)
    for (let p = 0; p < bgPalmPools.length; p++) { bgPalmPools[p].setMatrixAt(i, tmpMat); bgPalmPools[p].setColorAt(i, tmpColor) }
  }
  for (let p = 0; p < bgPalmPools.length; p++) {
    bgPalmPools[p].instanceMatrix.needsUpdate = true
    const ic = bgPalmPools[p].instanceColor
    if (ic) ic.needsUpdate = true
    bgPalmPools[p].count = 14
  }

  let swCount = 0, seawallCount = 0, palmHiCount = 0, palmLoCount = 0
  let lampHiCount = 0, lampLoCount = 0, lampLitHi = 0, lampLitLo = 0, lampOffHi = 0, lampOffLo = 0
  let hydrantHi = 0, hydrantLo = 0, hydrantBonnetHi = 0, hydrantBonnetLo = 0, puddleCount = 0, sprayCount = 0
  let activeLightCount = 0, activeGroundPoolCount = 0, currentNightFade = 1.0, lodDistSq = 55 * 55
  const isFar = (x: number, z: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z
    return dx * dx + dz * dz > lodDistSq
  }
  for (const p of [...palmPools, ...palmLod1Pools, ...hydrantPools, ...hydrantLod1Pools]) p.setColorAt(0, tmpColor)

  const handleSidewalk: InstanceHandler = (buf, o) => {
    if (swCount >= CAP_SIDEWALK) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    sidewalkPool.setMatrixAt(swCount++, tmpMat)
  }

  const handleSeawall: InstanceHandler = (buf, o) => {
    if (seawallCount >= CAP_SEAWALL) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpMat.elements[13] -= 0.014
    for (let i = 0; i < seawallPools.length; i++) seawallPools[i].setMatrixAt(seawallCount, tmpMat)
    seawallCount++
  }

  const handlePalm: InstanceHandler = (buf, o) => {
    const far = isFar(buf[o + 1], buf[o + 3])
    const idx = far ? palmLoCount : palmHiCount
    if (idx >= CAP_PALM) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    const dst = far ? palmLod1Pools : palmPools
    for (let i = 0; i < dst.length; i++) { dst[i].setMatrixAt(idx, tmpMat); dst[i].setColorAt(idx, tmpColor) }
    if (far) palmLoCount++; else palmHiCount++
  }

  const handleLamp: InstanceHandler = (buf, o) => {
    const lx = buf[o + 1], ly = buf[o + 2], lz = buf[o + 3], far = isFar(lx, lz)
    const idx = far ? lampLoCount : lampHiCount
    if (idx >= CAP_LAMP) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const isLit = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0
    ;(far ? lampPoleLod1Pool : lampPolePool).setMatrixAt(idx, tmpMat)
    if (isLit && currentNightFade > 0.01) {
      globeColorOn.setRGB(3.6 * currentNightFade, 2.2 * currentNightFade, 1.05 * currentNightFade)
      if (far) { lampGlobeLitLod1Pool.setMatrixAt(lampLitLo, tmpMat); lampGlobeLitLod1Pool.setColorAt(lampLitLo++, globeColorOn) }
      else { lampGlobeLitPool.setMatrixAt(lampLitHi, tmpMat); lampGlobeLitPool.setColorAt(lampLitHi++, globeColorOn) }
      if (activeLightCount < LAMP_MAX_GROUND_POOLS) {
        const src = sharedLightSources[activeLightCount++]
        src.x = lx; src.y = ly + LAMP_LIGHT_HEIGHT; src.z = lz
        src.color = LAMP_LIGHT_HEX; src.intensity = LAMP_LIGHT_INTENSITY * currentNightFade; src.distance = LAMP_LIGHT_DISTANCE; src.decay = LAMP_LIGHT_DECAY
      }
      if (activeGroundPoolCount < LAMP_MAX_GROUND_POOLS) {
        lampGroundPools.setLightPool(activeGroundPoolCount++, lx, Math.max(0.024, ly + 0.024), lz, LAMP_POOL_RADIUS, LAMP_LIGHT_HEX, LAMP_POOL_INTENSITY * currentNightFade)
      }
    } else if (far) {
      lampGlobeOffLod1Pool.setMatrixAt(lampOffLo++, tmpMat)
    } else {
      lampGlobeOffPool.setMatrixAt(lampOffHi++, tmpMat)
    }
    if (far) lampLoCount++; else lampHiCount++
  }

  const handleHydrant: InstanceHandler = (buf, o) => {
    const far = isFar(buf[o + 1], buf[o + 3])
    const idx = far ? hydrantLo : hydrantHi
    if (idx >= CAP_HYDRANT) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    const isIntact = (Math.round(buf[o + 13]) & FLAG_SHINY) !== 0
    const bDst = far ? hydrantBodyLod1Pools : hydrantBodyPools
    const bnDst = far ? hydrantBonnetLod1Pools : hydrantBonnetPools
    for (let i = 0; i < bDst.length; i++) { bDst[i].setMatrixAt(idx, tmpMat); bDst[i].setColorAt(idx, tmpColor) }
    if (isIntact) {
      const bIdx = far ? hydrantBonnetLo : hydrantBonnetHi
      for (let i = 0; i < bnDst.length; i++) { bnDst[i].setMatrixAt(bIdx, tmpMat); bnDst[i].setColorAt(bIdx, tmpColor) }
      if (far) hydrantBonnetLo++; else hydrantBonnetHi++
    } else if (puddleCount < CAP_HYDRANT) {
      hydrantPuddles.setPuddle(puddleCount++, buf[o + 1], 0.026, buf[o + 3], 1.0)
    }
    if (far) hydrantLo++; else hydrantHi++
  }

  const handleWaterSpray: InstanceHandler = (buf, o) => {
    if (sprayCount >= CAP_SPRAY) return
    const op = Math.max(0.0, Math.min(1.0, buf[o + 13]))
    const speed = Math.sqrt(buf[o + 4] * buf[o + 4] + buf[o + 5] * buf[o + 5] + buf[o + 6] * buf[o + 6])
    tmpPos.set(buf[o + 1], buf[o + 2], buf[o + 3])
    tmpQuat.copy(camera.quaternion)
    tmpScale.set(buf[o + 7] * 1.55, buf[o + 8] * (1.75 + Math.min(1.0, speed * 0.14)), buf[o + 9])
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12])
    sprayPool.setMatrixAt(sprayCount, tmpMat)
    sprayPool.setColorAt(sprayCount, tmpColor)
    sprayOpacityAttr.setX(sprayCount, op)
    sprayCount++
  }

  return {
    id: 'boulevard',
    handlers: [
      [MESH_SIDEWALK, handleSidewalk], [MESH_SEAWALL, handleSeawall], [MESH_PALM, handlePalm],
      [MESH_STREETLAMP, handleLamp], [MESH_HYDRANT, handleHydrant], [MESH_WATER_SPRAY, handleWaterSpray],
      ...furniture.handlers,
    ],
    trackedTextures: [...localTrackedTextures, ...furniture.trackedTextures],
    beginFrame(atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      const nt = Math.max(0, Math.min(1, (atmosphere.headlightIntensity - 0.02) / 0.83))
      currentNightFade = nt * nt * (3 - 2 * nt)
      swCount = 0; seawallCount = 0; palmHiCount = 0; palmLoCount = 0
      lampHiCount = 0; lampLoCount = 0; lampLitHi = 0; lampLitLo = 0; lampOffHi = 0; lampOffLo = 0
      hydrantHi = 0; hydrantLo = 0; hydrantBonnetHi = 0; hydrantBonnetLo = 0; puddleCount = 0; sprayCount = 0
      activeLightCount = 0; activeGroundPoolCount = 0
      if (foliageHandle) foliageHandle.timeUniform.value = (telemetry.tick * FIXED_DT_SEC) % 1000
      focusPos.set(telemetry.vehicle.x, telemetry.vehicle.y, telemetry.vehicle.z)
      furniture.beginFrame(currentNightFade)
    },
    endFrame() {
      sidewalkPool.count = swCount
      for (let i = 0; i < seawallPools.length; i++) seawallPools[i].count = seawallCount
      for (let i = 0; i < palmPools.length; i++) palmPools[i].count = palmHiCount
      for (let i = 0; i < palmLod1Pools.length; i++) palmLod1Pools[i].count = palmLoCount
      lampPolePool.count = lampHiCount; lampGlobeOffPool.count = lampOffHi; lampGlobeLitPool.count = lampLitHi
      lampPoleLod1Pool.count = lampLoCount; lampGlobeOffLod1Pool.count = lampOffLo; lampGlobeLitLod1Pool.count = lampLitLo
      for (let i = 0; i < hydrantBodyPools.length; i++) hydrantBodyPools[i].count = hydrantHi
      for (let i = 0; i < hydrantBonnetPools.length; i++) hydrantBonnetPools[i].count = hydrantBonnetHi
      for (let i = 0; i < hydrantBodyLod1Pools.length; i++) hydrantBodyLod1Pools[i].count = hydrantLo
      for (let i = 0; i < hydrantBonnetLod1Pools.length; i++) hydrantBonnetLod1Pools[i].count = hydrantBonnetLo
      hydrantPuddles.setCount(puddleCount)
      sprayPool.count = sprayCount
      if (sprayCount > 0) sprayOpacityAttr.needsUpdate = true
      for (let i = activeLightCount; i < LAMP_MAX_GROUND_POOLS; i++) sharedLightSources[i].intensity = 0
      const pavSrcs = furniture.activeLightSources
      for (let i = 0; i < 3; i++) {
        const dst = sharedLightSources[LAMP_MAX_GROUND_POOLS + i]
        const src = pavSrcs[i]
        dst.x = src.x; dst.y = src.y; dst.z = src.z; dst.color = src.color
        dst.intensity = src.intensity; dst.distance = src.distance; dst.decay = src.decay
      }
      sharedLightManager.update(focusPos, sharedLightSources)
      lampGroundPools.setCount(activeGroundPoolCount)
      furniture.endFrame()
      flushMeshPools(allPools)
    },
    applyQuality(tier: QualityTier) {
      lodDistSq = tier === 'medium' ? 185 * 185 : 220 * 220
      setPoolsShadow(seawallPools, false, true)
      for (let i = 0; i < palmPools.length; i++) {
        const pm = palmPools[i].material, mat = Array.isArray(pm) ? pm[0] : pm
        palmPools[i].castShadow = mat.name === 'palm_fronds_pbr' || (tier === 'high' && mat.name === 'palm_trunk_pbr')
        palmPools[i].receiveShadow = true
      }
      setPoolsShadow(lampShadowPools, tier === 'high', true)
      setPoolsShadow(hydrantPools, false, true)
      sidewalkPool.receiveShadow = true
      const bgCount = tier === 'medium' ? 6 : 8
      for (let i = 0; i < bgPalmPools.length; i++) {
        const bm = bgPalmPools[i].material, mat = Array.isArray(bm) ? bm[0] : bm
        const skipMed = tier === 'medium' && (mat.name === 'palm_crown_pbr' || mat.name === 'palm_planter_pbr')
        const c = skipMed ? 0 : bgCount
        bgPalmPools[i].count = c; bgPalmPools[i].visible = c > 0
      }
      sharedLightManager.setMaxActive(tier === 'medium' ? 2 : 3)
      furniture.applyQuality(tier)
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>()
      for (let i = 0; i < allPools.length; i++) {
        scene.remove(allPools[i])
        if (!bgPalmPools.includes(allPools[i]) && !disposedGeos.has(allPools[i].geometry)) {
          disposedGeos.add(allPools[i].geometry); allPools[i].geometry.dispose()
        }
      }
      dressing.dispose()
      hydrantPuddles.dispose()
      furniture.dispose()
      for (let i = 0; i < ownedMaterials.length; i++) ownedMaterials[i].dispose()
      for (let i = 0; i < localTrackedTextures.length; i++) localTrackedTextures[i].dispose()
      sharedLightManager.dispose()
      lampGroundPools.dispose()
    },
  }
}
