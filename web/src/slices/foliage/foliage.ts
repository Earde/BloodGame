import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { loadPbrSet } from '../../engine/materials'
import {
  composeInstanceMatrix, createMeshPool, disposeGltfGeometriesOnly,
  extractGltfPoolsPreserveMaps, extractLod1PoolsSharingMaterials, flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { applyStylizedFoliagePatch, applyWorldWeatheringPatch, type StylizedFoliageHandle } from '../../engine/surface-patches'
import type { SimTelemetry } from '../../engine/wasm'
import {
  MESH_COASTAL_FERN, MESH_COASTAL_HEDGE, MESH_COASTAL_SHRUB,
  MESH_LEAF_BURST, MESH_LIMESTONE_BOULDER, MESH_ROCK_CHIP, MESH_ROCK_DUST, MESH_ROCK_SPARK,
} from '../world-abi'
import { isInsidePromenadeBed, populateHeroBedPebbles, populateStaticScatter, PROMENADE_BEDS, STATIC_BOULDERS } from './scatter'
import {
  createBoulderDecalTexture, createCoastalBedGeometries, createCurbTexture,
  createDustPuffTexture, createLeafParticleTexture, createPlanterCurbGeometry,
  createRockChipGeometry, createStoneSparkTexture,
} from './textures'

const FIXED_DT_SEC = 0.016
const PROMENADE_MAX_ABS_X = 24.5
const FLAG_RUSTLING_BIT = 16
const CAP_SHRUB = 20
const CAP_FERN = 16
const CAP_HEDGE = 12
const CAP_BOULDER = 16
const CAP_LEAF = 48
const BG_SHRUB_CAP = 6
const BG_FERN_CAP = 6
const BG_HEDGE_CAP = 2
const BG_BOULDER_CAP = 4
const PLANTER_BASE_RADIUS = 0.79

function attachOpacityShader(
  mat: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial,
  cacheKey: string,
  brightUniform?: { value: number },
): void {
  chainOnBeforeCompile(mat, cacheKey, (sh) => {
    if (brightUniform) sh.uniforms.uDustBright = brightUniform
    sh.vertexShader = 'attribute float aOpacity;\nvarying float vLeafOp;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvLeafOp = aOpacity;',
    )
    const tintLine = brightUniform
      ? 'gl_FragColor.rgb *= uDustBright;\ngl_FragColor.a *= clamp(vLeafOp, 0.0, 1.0);\n#include <dithering_fragment>'
      : 'gl_FragColor.a *= clamp(vLeafOp, 0.0, 1.0);\n#include <dithering_fragment>'
    const fragPrefix = brightUniform ? 'uniform float uDustBright;\nvarying float vLeafOp;\n' : 'varying float vLeafOp;\n'
    sh.fragmentShader = fragPrefix + sh.fragmentShader.replace('#include <dithering_fragment>', tintLine)
  })
}

export async function createFoliageSlice(ctx: SliceContext, texLoader: THREE.TextureLoader, gltfLoader: GLTFLoader): Promise<RenderSlice> {
  const { scene, camera } = ctx
  const [mulchPbr, shrubGltf, shrubLod1Gltf, fernGltf, fernLod1Gltf, hedgeGltf, hedgeLod1Gltf, rockGltf, rockLod1Gltf] = await Promise.all([
    loadPbrSet(texLoader, './assets/textures/forest_ground_04', 'forest_ground_04', 1, 1, ctx.maxAniso),
    gltfLoader.loadAsync('./assets/coastal_shrub.glb'), gltfLoader.loadAsync('./assets/coastal_shrub_lod1.glb'),
    gltfLoader.loadAsync('./assets/coastal_fern.glb'), gltfLoader.loadAsync('./assets/coastal_fern_lod1.glb'),
    gltfLoader.loadAsync('./assets/coastal_hedgerow.glb'), gltfLoader.loadAsync('./assets/coastal_hedgerow_lod1.glb'),
    gltfLoader.loadAsync('./assets/limestone_boulder.glb'), gltfLoader.loadAsync('./assets/limestone_boulder_lod1.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const ownedMaterials: THREE.Material[] = []
  const foliageHandles: StylizedFoliageHandle[] = []
  const baseSwayAmps: number[] = []
  const baseTranslucencies: number[] = []
  const dustBrightUniform = { value: 1.0 }

  const extractFoliageSet = (
    hiScene: THREE.Group, loScene: THREE.Group, cap: number,
    swayAmp: number, swayFreq: number, swayHeightScale: number, translucency: number, centerY: number, castShadow: boolean, leafRoughness: number,
  ) => {
    const hiPools = Array.from(extractGltfPoolsPreserveMaps(hiScene, cap, castShadow, true, {
      ctx, trackedTextures, ownedMaterials, vertexColors: false,
      onMaterial(mat) {
        if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
          mat.side = THREE.DoubleSide
          mat.alphaTest = 0.28
          const h = applyStylizedFoliagePatch(mat, {
            canopyCenter: new THREE.Vector3(0, centerY, 0), domeBlend: 0.48,
            swayAmp, swayFreq, swayHeightScale, translucency, sssTint: 0xa8c842, useImpulse: true, cacheKey: 'fol-impulse-v6',
          })
          mat.color.set('#ffffff'); mat.roughness = leafRoughness; mat.envMapIntensity = 0.28
          foliageHandles.push(h); baseSwayAmps.push(swayAmp); baseTranslucencies.push(translucency)
        }
      },
    }).values())
    disposeGltfGeometriesOnly(hiScene)
    const loPools = extractLod1PoolsSharingMaterials(loScene, cap, scene, hiPools, { nameSuffix: '_lod1' })
    for (const p of loPools) p.castShadow = false
    const impHi = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3)
    const impLo = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3)
    for (const p of hiPools) p.geometry.setAttribute('aFoliageImpulse', impHi)
    for (const p of loPools) p.geometry.setAttribute('aFoliageImpulse', impLo)
    return { hiPools, loPools, impHi, impLo, impDirtyHi: false, impDirtyLo: false }
  }

  const shrub = extractFoliageSet(shrubGltf.scene, shrubLod1Gltf.scene, CAP_SHRUB, 0.17, 1.85, 1.25, 0.36, 0.45, true, 1.0)
  const fern = extractFoliageSet(fernGltf.scene, fernLod1Gltf.scene, CAP_FERN, 0.19, 2.25, 1.80, 0.44, 0.30, true, 1.0)
  const hedge = extractFoliageSet(hedgeGltf.scene, hedgeLod1Gltf.scene, CAP_HEDGE, 0.14, 1.55, 1.15, 0.42, 0.50, true, 1.0)

  const rockHiPools = Array.from(extractGltfPoolsPreserveMaps(rockGltf.scene, CAP_BOULDER, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat) {
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        mat.color.set('#ffffff'); mat.roughness = 1.0; mat.envMapIntensity = 0.46
        applyWorldWeatheringPatch(mat, {
          grimeHeight: 0.24, grimeStrength: 0.08, sunBleachStrength: 0.10,
          macroScale: 0.14, macroStrength: 0.06, cacheKey: 'fol-boulder-weather-v4',
        })
      }
    },
  }).values())
  disposeGltfGeometriesOnly(rockGltf.scene)
  const rockLoPools = extractLod1PoolsSharingMaterials(rockLod1Gltf.scene, CAP_BOULDER, scene, rockHiPools, { nameSuffix: '_lod1' })

  const bgSharedGeos: { geo: THREE.BufferGeometry; sharedKeys: string[] }[] = []
  const cloneStaticBg = (srcPools: THREE.InstancedMesh[], cap: number, mode: 'shrub' | 'fern' | 'hedge' | 'boulder') => {
    const out = srcPools.map((src) => {
      const m = Array.isArray(src.material) ? src.material[0] : src.material
      const g = new THREE.BufferGeometry()
      const sharedKeys: string[] = []
      if (src.geometry.index) g.setIndex(src.geometry.index)
      for (const [k, attr] of Object.entries(src.geometry.attributes)) {
        if (k === 'aFoliageImpulse') continue
        g.setAttribute(k, attr); sharedKeys.push(k)
      }
      if (src.geometry.attributes.aFoliageImpulse) {
        g.setAttribute('aFoliageImpulse', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3))
      }
      bgSharedGeos.push({ geo: g, sharedKeys })
      return createMeshPool(g, m, cap, { castShadow: false, receiveShadow: true, scene })
    })
    populateStaticScatter(out, cap, mode)
    return out
  }
  const bgShrub = cloneStaticBg(shrub.loPools, BG_SHRUB_CAP, 'shrub')
  const bgFern = cloneStaticBg(fern.loPools, BG_FERN_CAP, 'fern')
  const bgHedge = cloneStaticBg(hedge.loPools, BG_HEDGE_CAP, 'hedge')
  const bgRock = cloneStaticBg(rockLoPools, BG_BOULDER_CAP, 'boulder')

  const curbTex = createCurbTexture()
  const decalTex = createBoulderDecalTexture(), dustTex = createDustPuffTexture()
  const leafTex = createLeafParticleTexture()
  const stoneSparkTex = createStoneSparkTexture()
  trackedTextures.push(mulchPbr.map, mulchPbr.normalMap, mulchPbr.armMap, curbTex, decalTex, dustTex, leafTex, stoneSparkTex)

  // Sculpted 20-sided hollow chamfered coral-limestone curb surrounding recessed CC0 natural mulch.
  const bedGeo = new THREE.CircleGeometry(PLANTER_BASE_RADIUS, 20)
  bedGeo.rotateX(-Math.PI / 2)
  const bUv = bedGeo.attributes.uv as THREE.BufferAttribute
  const uvScale = PLANTER_BASE_RADIUS * 2 * 0.72
  for (let i = 0; i < bUv.count; i++) bUv.setXY(i, (bUv.getX(i) - 0.5) * uvScale, (bUv.getY(i) - 0.5) * uvScale)
  const coastalBedMulchMat = new THREE.MeshStandardMaterial({
    color: '#dac4a4', map: mulchPbr.map, normalMap: mulchPbr.normalMap, normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: mulchPbr.armMap, aoMap: mulchPbr.armMap, aoMapIntensity: 0.42, roughness: 1.0, metalness: 0.0, envMapIntensity: 0.16,
  })
  ctx.setupMaterial(coastalBedMulchMat); applyWorldWeatheringPatch(coastalBedMulchMat, { grimeHeight: 0.0, grimeStrength: 0.0, sunBleachStrength: 0.08, macroScale: 1.45, macroStrength: 0.14, cacheKey: 'fol-mulch-breakup-v1' }); ownedMaterials.push(coastalBedMulchMat)
  const bedPool = createMeshPool(bedGeo, coastalBedMulchMat, CAP_SHRUB + CAP_FERN + CAP_HEDGE, { castShadow: false, receiveShadow: true, scene })

  const rimGeo = createPlanterCurbGeometry(0.78, 0.96, 0.105, 20)
  const rimMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: curbTex, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.28 })
  ctx.setupMaterial(rimMat); ownedMaterials.push(rimMat)
  const rimPool = createMeshPool(rimGeo, rimMat, CAP_SHRUB + CAP_FERN + CAP_HEDGE, { castShadow: false, receiveShadow: true, scene })

  // Cohesive rounded-rectangle coastal garden bed uniting east-promenade Hero flora & boulder 0.
  const { mulchGeo: coastalMulchGeo, curbGeo: coastalCurbGeo } = createCoastalBedGeometries(4.35, 7.35, 0.22, 0.095)
  const coastalBedMulchPool = createMeshPool(coastalMulchGeo, coastalBedMulchMat, PROMENADE_BEDS.length, { castShadow: false, receiveShadow: true, scene })
  const coastalBedCurbPool = createMeshPool(coastalCurbGeo, rimMat, PROMENADE_BEDS.length, { castShadow: false, receiveShadow: true, scene })
  const bInitM = new THREE.Matrix4(), bInitP = new THREE.Vector3(), bInitQ = new THREE.Quaternion(), bInitS = new THREE.Vector3()
  for (let i = 0; i < PROMENADE_BEDS.length; i++) {
    const b = PROMENADE_BEDS[i]
    bInitP.set(b.cx, 0.002, b.cz); bInitS.set(b.wx / 4.35, 1.0, b.lz / 7.35)
    bInitM.compose(bInitP, bInitQ, bInitS)
    coastalBedMulchPool.setMatrixAt(i, bInitM)
    coastalBedCurbPool.setMatrixAt(i, bInitM)
  }
  coastalBedMulchPool.count = PROMENADE_BEDS.length; coastalBedCurbPool.count = PROMENADE_BEDS.length
  coastalBedMulchPool.instanceMatrix.needsUpdate = true; coastalBedCurbPool.instanceMatrix.needsUpdate = true
  coastalBedMulchPool.visible = true; coastalBedCurbPool.visible = true

  // Subtle shadow-receiving dark contact-AO skirt under promenade boulders (zero pale sand halo).
  const decalGeo = new THREE.PlaneGeometry(2.2, 2.2)
  decalGeo.rotateX(-Math.PI / 2)
  const decalMat = new THREE.MeshStandardMaterial({
    color: '#ffffff', map: decalTex, roughness: 0.96, metalness: 0.0, envMapIntensity: 0.06,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  ctx.setupMaterial(decalMat); ownedMaterials.push(decalMat)
  const decalPool = createMeshPool(decalGeo, decalMat, CAP_BOULDER, { castShadow: false, receiveShadow: true, scene })

  const leafGeo = new THREE.PlaneGeometry(1.0, 1.0)
  leafGeo.rotateX(-Math.PI / 2)
  const leafOpAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_LEAF), 1)
  leafGeo.setAttribute('aOpacity', leafOpAttr)
  const leafMat = new THREE.MeshLambertMaterial({
    map: leafTex, color: 0xffffff, alphaTest: 0.15, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  })
  attachOpacityShader(leafMat, 'foliage-leaf-burst-v2'); ownedMaterials.push(leafMat)
  const leafPool = createMeshPool(leafGeo, leafMat, CAP_LEAF, { castShadow: false, receiveShadow: false, scene }); leafPool.userData.skipAov = true

  // Warm sunlit mineral dust puff immune to cool cobalt shadow fill (night-dimmed via uDustBright).
  const dustGeo = new THREE.PlaneGeometry(1.0, 1.0)
  const dustOpAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_LEAF), 1)
  dustGeo.setAttribute('aOpacity', dustOpAttr)
  const dustMat = new THREE.MeshBasicMaterial({
    map: dustTex, color: 0xf5ead4, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  })
  attachOpacityShader(dustMat, 'foliage-dust-puff-v3', dustBrightUniform); ownedMaterials.push(dustMat)
  const dustPool = createMeshPool(dustGeo, dustMat, CAP_LEAF, { castShadow: false, receiveShadow: false, scene }); dustPool.userData.skipAov = true

  const chipGeo = createRockChipGeometry()
  const chipMat = new THREE.MeshStandardMaterial({
    color: '#eee2ca', map: curbTex, emissive: '#9a8868', emissiveIntensity: 0.35,
    roughness: 0.94, metalness: 0.0, envMapIntensity: 0.10,
  })
  ctx.setupMaterial(chipMat); ownedMaterials.push(chipMat)
  const chipPool = createMeshPool(chipGeo, chipMat, CAP_LEAF, { castShadow: false, receiveShadow: false, scene })
  const bedPebbleMat = new THREE.MeshStandardMaterial({ color: '#d4c4a8', map: curbTex, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.14 })
  ctx.setupMaterial(bedPebbleMat); ownedMaterials.push(bedPebbleMat)
  const bedPebblePool = createMeshPool(chipGeo, bedPebbleMat, 66, { castShadow: false, receiveShadow: true, scene }); populateHeroBedPebbles(bedPebblePool, 66)

  // Dedicated warm pale-amber limestone flint ricochet sparks (zero metallic cyan welding tint).
  const rockSparkGeo = new THREE.PlaneGeometry(1.0, 1.0)
  const rockSparkMat = new THREE.MeshBasicMaterial({
    map: stoneSparkTex, color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  })
  ownedMaterials.push(rockSparkMat)
  const rockSparkPool = createMeshPool(rockSparkGeo, rockSparkMat, CAP_LEAF, { castShadow: false, receiveShadow: false, scene })
  rockSparkPool.renderOrder = 3
  rockSparkPool.userData.skipAov = true

  const allDynamicPools: THREE.InstancedMesh[] = [
    ...shrub.hiPools, ...shrub.loPools, ...fern.hiPools, ...fern.loPools,
    ...hedge.hiPools, ...hedge.loPools, ...rockHiPools, ...rockLoPools,
    bedPool, rimPool, decalPool, leafPool, dustPool, chipPool, rockSparkPool,
  ]
  const allBgPools: THREE.InstancedMesh[] = [...bgShrub, ...bgFern, ...bgHedge, ...bgRock, coastalBedMulchPool, coastalBedCurbPool, bedPebblePool]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color(1, 1, 1)
  const bedPos = new THREE.Vector3(), bedEuler = new THREE.Euler(), bedQuat = new THREE.Quaternion()
  const bedScale = new THREE.Vector3(), bedMat4 = new THREE.Matrix4()
  const tmpProjScreen = new THREE.Matrix4(), tmpFrustum = new THREE.Frustum(), tmpSphere = new THREE.Sphere(new THREE.Vector3(), 2.8)
  const dustZAxis = new THREE.Vector3(0, 0, 1), dustRollQ = new THREE.Quaternion()
  const spDir = new THREE.Vector3(), spToCam = new THREE.Vector3(), spNorm = new THREE.Vector3(), spUp = new THREE.Vector3(), spBasis = new THREE.Matrix4()
  for (const p of allDynamicPools) p.setColorAt(0, tmpColor)

  let shHi = 0, shLo = 0, fnHi = 0, fnLo = 0, hgHi = 0, hgLo = 0, rkHi = 0, rkLo = 0
  let shSlot = 0, fnSlot = 0, hgSlot = 0, rkSlot = 0
  let lfCnt = 0, dsCnt = 0, chCnt = 0, spCnt = 0, bedCnt = 0, rimCnt = 0, decCnt = 0
  let lodEnterSq = 13.0 * 13.0, lodExitSq = 11.2 * 11.2
  const lodStates = new Uint8Array(64)

  const addPromenadeBed = (x: number, y: number, z: number, rx: number, rz: number, yaw: number) => {
    if (Math.abs(x) > PROMENADE_MAX_ABS_X || isInsidePromenadeBed(x, z) || bedCnt >= CAP_SHRUB + CAP_FERN + CAP_HEDGE) return
    bedEuler.set(0, yaw, 0); bedQuat.setFromEuler(bedEuler)
    bedPos.set(x, y + 0.024, z); bedScale.set(rx / PLANTER_BASE_RADIUS, 1.0, rz / PLANTER_BASE_RADIUS); bedMat4.compose(bedPos, bedQuat, bedScale)
    bedPool.setMatrixAt(bedCnt++, bedMat4)
    bedPos.set(x, y + 0.002, z); bedScale.set(rx / PLANTER_BASE_RADIUS, 1.0, rz / PLANTER_BASE_RADIUS); bedMat4.compose(bedPos, bedQuat, bedScale)
    rimPool.setMatrixAt(rimCnt++, bedMat4)
  }
  const addBoulderDecal = (x: number, y: number, z: number, sc: number, yaw: number) => {
    if (decCnt >= CAP_BOULDER) return
    bedEuler.set(0, yaw, 0); bedQuat.setFromEuler(bedEuler)
    bedPos.set(x, y + (isInsidePromenadeBed(x, z) ? 0.043 : 0.008), z); bedScale.set(1.08 * sc, 1.0, 0.98 * sc); bedMat4.compose(bedPos, bedQuat, bedScale)
    decalPool.setMatrixAt(decCnt++, bedMat4)
  }
  const isVisible = (x: number, y: number, z: number, r = 2.8) => {
    tmpSphere.center.set(x, y + 0.6, z); tmpSphere.radius = r
    return tmpFrustum.intersectsSphere(tmpSphere)
  }
  const isFar = (slot: number, x: number, y: number, z: number) => {
    const dx = x - camera.position.x, dy = y - camera.position.y, dz = z - camera.position.z
    const d2 = dx * dx + dy * dy + dz * dz
    if (slot >= lodStates.length) return d2 > lodEnterSq
    const far = lodStates[slot] ? d2 > lodExitSq : d2 > lodEnterSq
    lodStates[slot] = far ? 1 : 0
    return far
  }
  const composeWithY = (buf: Float32Array, o: number, yOff: number) => {
    tmpPos.set(buf[o + 1], buf[o + 2] + yOff, buf[o + 3])
    tmpEuler.set(buf[o + 5], buf[o + 4], buf[o + 6])
    tmpQuat.setFromEuler(tmpEuler)
    tmpScale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
  }

  const pushFoliage = (
    set: typeof shrub, slot: number, buf: Float32Array, o: number,
    hiIdx: number, loIdx: number, cap: number, bedRx: number, bedRz: number,
  ): number => {
    const bx = buf[o + 1], by = buf[o + 2], bz = buf[o + 3]
    if (!isVisible(bx, by, bz, 2.8)) return 0
    const far = isFar(slot, bx, by, bz), idx = far ? loIdx : hiIdx
    if (idx >= cap) return 0
    const baseSc = (buf[o + 7] + 0.30 * buf[o + 8]) / 1.30
    addPromenadeBed(bx, by, bz, bedRx * baseSc, bedRz * baseSc, buf[o + 4])
    composeWithY(buf, o, Math.abs(bx) <= PROMENADE_MAX_ABS_X ? (set === fern && isInsidePromenadeBed(bx, bz) ? 0.040 : 0.032) : -0.02)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12])
    const dst = far ? set.loPools : set.hiPools
    const imp = far ? set.impLo : set.impHi
    for (let i = 0; i < dst.length; i++) { dst[i].setMatrixAt(idx, tmpMat); dst[i].setColorAt(idx, tmpColor) }
    const isRustling = (Math.round(buf[o + 13]) & FLAG_RUSTLING_BIT) !== 0
    const leanMag = isRustling ? Math.hypot(buf[o + 5], buf[o + 6]) : 0
    const impFade = Math.min(1, leanMag / 0.14)
    const maxFlutter = set === fern ? 0.11 : 0.19
    const ix = buf[o + 6] * -0.45 * impFade, iy = buf[o + 5] * 0.45 * impFade, iz = Math.min(maxFlutter, leanMag * 0.65) * impFade
    if (imp.getX(idx) !== ix || imp.getY(idx) !== iy || imp.getZ(idx) !== iz) {
      imp.setXYZ(idx, ix, iy, iz)
      if (far) set.impDirtyLo = true; else set.impDirtyHi = true
    }
    return far ? 2 : 1
  }

  const handleShrub: InstanceHandler = (b, o) => { const r = pushFoliage(shrub, shSlot++, b, o, shHi, shLo, CAP_SHRUB, 0.84, 0.84); if (r === 2) shLo++; else if (r === 1) shHi++ }
  const handleFern: InstanceHandler = (b, o) => { const r = pushFoliage(fern, 20 + fnSlot++, b, o, fnHi, fnLo, CAP_FERN, 0.78, 0.78); if (r === 2) fnLo++; else if (r === 1) fnHi++ }
  const handleHedge: InstanceHandler = (b, o) => { const r = pushFoliage(hedge, 36 + hgSlot++, b, o, hgHi, hgLo, CAP_HEDGE, 1.20, 0.78); if (r === 2) hgLo++; else if (r === 1) hgHi++ }
  const handleBoulder: InstanceHandler = (b, o) => {
    const slot = 48 + rkSlot++
    if (!isVisible(b[o + 1], b[o + 2], b[o + 3], 2.2)) return
    const far = isFar(slot, b[o + 1], b[o + 2], b[o + 3]), idx = far ? rkLo : rkHi
    if (idx >= CAP_BOULDER) return
    addBoulderDecal(b[o + 1], b[o + 2], b[o + 3], b[o + 7], b[o + 4])
    if (Math.abs(b[o + 1]) <= PROMENADE_MAX_ABS_X) addPromenadeBed(b[o + 1], b[o + 2], b[o + 3], 1.12 * b[o + 7], 1.02 * b[o + 7], b[o + 4])
    composeWithY(b, o, Math.abs(b[o + 1]) > PROMENADE_MAX_ABS_X ? -0.14 : -0.055)
    tmpColor.setRGB(b[o + 10], b[o + 11], b[o + 12])
    const dst = far ? rockLoPools : rockHiPools
    for (let i = 0; i < dst.length; i++) { dst[i].setMatrixAt(idx, tmpMat); dst[i].setColorAt(idx, tmpColor) }
    if (far) rkLo++; else rkHi++
  }
  const handleLeaf: InstanceHandler = (b, o) => {
    if (lfCnt >= CAP_LEAF) return
    composeInstanceMatrix(b, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    leafPool.setMatrixAt(lfCnt, tmpMat)
    leafPool.setColorAt(lfCnt, tmpColor.setRGB(b[o + 10], b[o + 11], b[o + 12]))
    leafOpAttr.setX(lfCnt, Math.max(0, Math.min(1, b[o + 13])))
    lfCnt++
  }
  const handleChip: InstanceHandler = (b, o) => {
    if (chCnt >= CAP_LEAF) return
    const a = Math.max(0, Math.min(1, b[o + 13]))
    const chipSeed = (((b[o + 10] * 17.3 + b[o + 12] * 31.7) % 1) + 1) % 1
    const chipScale = (a < 0.15 ? a / 0.15 : 1.0) * (0.90 + chipSeed * 0.45)
    tmpPos.set(b[o + 1], b[o + 2], b[o + 3])
    tmpEuler.set(b[o + 5], b[o + 4], b[o + 6]); tmpQuat.setFromEuler(tmpEuler)
    tmpScale.set(b[o + 7] * chipScale, b[o + 8] * chipScale, b[o + 9] * chipScale)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    chipPool.setMatrixAt(chCnt, tmpMat)
    chipPool.setColorAt(chCnt, tmpColor.setRGB(b[o + 10], b[o + 11], b[o + 12]))
    chCnt++
  }
  const handleDust: InstanceHandler = (b, o) => {
    if (dsCnt >= CAP_LEAF) return
    tmpPos.set(b[o + 1], b[o + 2], b[o + 3]); tmpScale.set(b[o + 7], b[o + 8], b[o + 9])
    const a = Math.max(0, Math.min(1, b[o + 13]))
    tmpScale.multiplyScalar(0.92 + (1 - a) * 1.35)
    dustRollQ.setFromAxisAngle(dustZAxis, b[o + 4])
    tmpQuat.copy(camera.quaternion).multiply(dustRollQ)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    dustPool.setMatrixAt(dsCnt, tmpMat)
    dustPool.setColorAt(dsCnt, tmpColor.setRGB(b[o + 10], b[o + 11], b[o + 12]))
    dustOpAttr.setX(dsCnt, a * 0.78)
    dsCnt++
  }
  // Contract: PARTICLE_SPARK encodes velocity (vx, vy, vz) in instance rotation slots [4, 5, 6].
  const handleRockSpark: InstanceHandler = (b, o) => {
    if (spCnt >= CAP_LEAF) return
    const a = Math.max(0, Math.min(1, b[o + 13]))
    if (a <= 0.01) return
    tmpPos.set(b[o + 1], b[o + 2], b[o + 3])
    const vx = b[o + 4], vy = b[o + 5], vz = b[o + 6]
    const spd = Math.hypot(vx, vy, vz)
    if (spd > 1e-4) spDir.set(vx / spd, vy / spd, vz / spd)
    else spDir.set(1, 0, 0)
    spToCam.subVectors(camera.position, tmpPos)
    spNorm.copy(spToCam).addScaledVector(spDir, -spToCam.dot(spDir))
    if (spNorm.lengthSq() < 1e-6) spNorm.set(0, 0, 1).addScaledVector(spDir, -spDir.z)
    spNorm.normalize(); spUp.crossVectors(spNorm, spDir).normalize()
    spBasis.makeBasis(spDir, spUp, spNorm); tmpQuat.setFromRotationMatrix(spBasis)
    tmpScale.set(Math.min(0.28, Math.max(0.06, (0.14 + spd * 0.025) * (0.45 + 0.55 * a))), 0.014, 1.0)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    rockSparkPool.setMatrixAt(spCnt, tmpMat)
    rockSparkPool.setColorAt(spCnt, tmpColor.setRGB(4.8 * a, 2.15 * a, 0.24 * a))
    spCnt++
  }

  return {
    id: 'foliage',
    handlers: [
      [MESH_COASTAL_SHRUB, handleShrub], [MESH_COASTAL_FERN, handleFern], [MESH_COASTAL_HEDGE, handleHedge],
      [MESH_LIMESTONE_BOULDER, handleBoulder], [MESH_LEAF_BURST, handleLeaf],
      [MESH_ROCK_CHIP, handleChip], [MESH_ROCK_DUST, handleDust], [MESH_ROCK_SPARK, handleRockSpark],
    ],
    trackedTextures,
    beginFrame(atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      shHi = 0; shLo = 0; fnHi = 0; fnLo = 0; hgHi = 0; hgLo = 0; rkHi = 0; rkLo = 0
      shrub.impDirtyHi = shrub.impDirtyLo = fern.impDirtyHi = fern.impDirtyLo = hedge.impDirtyHi = hedge.impDirtyLo = false
      shSlot = 0; fnSlot = 0; hgSlot = 0; rkSlot = 0
      lfCnt = 0; dsCnt = 0; chCnt = 0; spCnt = 0; bedCnt = 0; rimCnt = 0; decCnt = 0
      if (bgRock.length > 0 && bgRock[0].visible) for (let i = 0; i < STATIC_BOULDERS.length; i++) { const sb = STATIC_BOULDERS[i]; addBoulderDecal(sb[0], sb[1] + 0.16, sb[2], sb[3] * 1.45, 0) }
      camera.updateMatrixWorld()
      tmpProjScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      tmpFrustum.setFromProjectionMatrix(tmpProjScreen)
      const night = Math.max(0, Math.min(1, atmosphere.headlightIntensity))
      const breezeScale = 1.0 - night * 0.45
      dustBrightUniform.value = 1.0 - night * 0.55
      chipMat.emissiveIntensity = 0.35 * (1.0 - night * 0.85)
      const simT = (telemetry.tick * FIXED_DT_SEC) % 86400
      const sssScale = 1.0 - night * 0.88
      for (let i = 0; i < foliageHandles.length; i++) {
        foliageHandles[i].timeUniform.value = simT
        foliageHandles[i].swayAmpUniform.value = baseSwayAmps[i] * breezeScale
        foliageHandles[i].translucencyUniform.value = baseTranslucencies[i] * sssScale
      }
    },
    endFrame() {
      for (const p of shrub.hiPools) p.count = shHi
      for (const p of shrub.loPools) p.count = shLo
      for (const p of fern.hiPools) p.count = fnHi
      for (const p of fern.loPools) p.count = fnLo
      for (const p of hedge.hiPools) p.count = hgHi
      for (const p of hedge.loPools) p.count = hgLo
      for (const p of rockHiPools) p.count = rkHi
      for (const p of rockLoPools) p.count = rkLo
      bedPool.count = bedCnt; rimPool.count = rimCnt; decalPool.count = decCnt
      leafPool.count = lfCnt; dustPool.count = dsCnt; chipPool.count = chCnt; rockSparkPool.count = spCnt
      for (const p of allDynamicPools) p.visible = p.count > 0
      if (shHi > 0 && shrub.impDirtyHi) shrub.impHi.needsUpdate = true
      if (shLo > 0 && shrub.impDirtyLo) shrub.impLo.needsUpdate = true
      if (fnHi > 0 && fern.impDirtyHi) fern.impHi.needsUpdate = true
      if (fnLo > 0 && fern.impDirtyLo) fern.impLo.needsUpdate = true
      if (hgHi > 0 && hedge.impDirtyHi) hedge.impHi.needsUpdate = true
      if (hgLo > 0 && hedge.impDirtyLo) hedge.impLo.needsUpdate = true
      if (lfCnt > 0) leafOpAttr.needsUpdate = true
      if (dsCnt > 0) dustOpAttr.needsUpdate = true
      flushMeshPools(allDynamicPools)
    },
    applyQuality(tier: QualityTier) {
      lodEnterSq = tier === 'medium' ? 13.0 * 13.0 : 14.5 * 14.5
      lodExitSq = tier === 'medium' ? 11.2 * 11.2 : 12.5 * 12.5
      const sc = tier === 'medium' ? [0, 0, 0, 0] : [BG_SHRUB_CAP, BG_FERN_CAP, BG_HEDGE_CAP, BG_BOULDER_CAP]
      for (const p of bgShrub) { p.count = sc[0]; p.visible = sc[0] > 0 }
      for (const p of bgFern) { p.count = sc[1]; p.visible = sc[1] > 0 }
      for (const p of bgHedge) { p.count = sc[2]; p.visible = sc[2] > 0 }
      for (const p of bgRock) { p.count = sc[3]; p.visible = sc[3] > 0 }
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>()
      for (const p of allDynamicPools) {
        scene.remove(p)
        if (!disposedGeos.has(p.geometry)) { disposedGeos.add(p.geometry); p.geometry.dispose() }
        p.dispose()
      }
      for (const { geo, sharedKeys } of bgSharedGeos) {
        if (geo.index) geo.setIndex(null)
        for (const k of sharedKeys) geo.deleteAttribute(k)
        geo.dispose()
      }
      for (const p of allBgPools) { scene.remove(p); p.dispose() }
      coastalMulchGeo.dispose(); coastalCurbGeo.dispose()
      for (const m of ownedMaterials) m.dispose()
      for (const t of trackedTextures) t.dispose()
    },
  }
}
