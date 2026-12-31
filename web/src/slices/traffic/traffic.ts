import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_BRAKING, FLAG_EMISSIVE } from '../../engine/abi'
import { createContactShadowPool } from '../../engine/decals'
import { createGroundLightPool } from '../../engine/local-lights'
import {
  composeInstanceMatrix,
  disposeGltfGeometriesOnly,
  extractGltfPoolsPreserveMaps,
  extractLod1PoolsSharingMaterials,
  flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import type { SimTelemetry } from '../../engine/wasm'
import { MESH_VCPD_CRUISER, MESH_VICE_CRUISER } from '../world-abi'

const CAP_CRUISER = 4
const CAP_VCPD = 2
const CAP_GROUND_LIGHTS = 4
const CAP_CONTACT_SHADOWS = 6

const FLAG_TRAFFIC_SIREN = 16
const FLAG_TRAFFIC_DISABLED = 32

const STROBE_RED_HEX = 0xff1018
const STROBE_BLUE_HEX = 0x1068ff
const STROBE_ON_INTENSITY = 4.8
const STROBE_OFF_INTENSITY = 0.22

const isBodyMesh = (name: string) => name.startsWith('cruiser_body') || name.startsWith('vcpd_body')
const isStrobeRed = (name: string) => name.startsWith('vcpd_strobe_red')
const isStrobeBlue = (name: string) => name.startsWith('vcpd_strobe_blue')

interface VehicleTierPools {
  all: THREE.InstancedMesh[]
  body: THREE.InstancedMesh[]
  strobeRed: THREE.InstancedMesh[]
  strobeBlue: THREE.InstancedMesh[]
  nonStrobe: THREE.InstancedMesh[]
}

function splitPools(pools: THREE.InstancedMesh[]): VehicleTierPools {
  const body: THREE.InstancedMesh[] = []
  const strobeRed: THREE.InstancedMesh[] = []
  const strobeBlue: THREE.InstancedMesh[] = []
  const nonStrobe: THREE.InstancedMesh[] = []
  for (const p of pools) {
    if (isBodyMesh(p.name)) body.push(p)
    if (isStrobeRed(p.name)) strobeRed.push(p)
    else if (isStrobeBlue(p.name)) strobeBlue.push(p)
    else nonStrobe.push(p)
  }
  return { all: pools, body, strobeRed, strobeBlue, nonStrobe }
}

export async function createTrafficSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const { scene } = ctx
  const [cruiserGltf, cruiserLod1Gltf, vcpdGltf, vcpdLod1Gltf] = await Promise.all([
    gltfLoader.loadAsync('./assets/vice_cruiser.glb'),
    gltfLoader.loadAsync('./assets/vice_cruiser_lod1.glb'),
    gltfLoader.loadAsync('./assets/vcpd_cruiser.glb'),
    gltfLoader.loadAsync('./assets/vcpd_cruiser_lod1.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const ownedMaterials: THREE.Material[] = []
  const detailMats: THREE.MeshStandardMaterial[] = []
  const strobeRedMats: THREE.MeshStandardMaterial[] = []
  const strobeBlueMats: THREE.MeshStandardMaterial[] = []

  const configureMat = (mat: THREE.Material, name: string) => {
    if (!(mat instanceof THREE.MeshStandardMaterial)) return
    if (name.startsWith('cruiser_glass') || name.startsWith('vcpd_glass')) {
      mat.roughness = 0.05
      mat.metalness = 0.25
      mat.envMapIntensity = 1.9
    } else if (name.startsWith('cruiser_details') || name.startsWith('vcpd_details')) {
      mat.toneMapped = false
      detailMats.push(mat)
    } else if (isStrobeRed(name)) {
      mat.toneMapped = false
      mat.color.setHex(0x000000)
      mat.roughness = 0.9
      mat.envMapIntensity = 0
      mat.emissive.setRGB(1.0, 0.02, 0.03)
      mat.emissiveIntensity = STROBE_OFF_INTENSITY
      strobeRedMats.push(mat)
    } else if (isStrobeBlue(name)) {
      mat.toneMapped = false
      mat.color.setHex(0x000000)
      mat.roughness = 0.9
      mat.envMapIntensity = 0
      mat.emissive.setRGB(0.02, 0.25, 1.0)
      mat.emissiveIntensity = STROBE_OFF_INTENSITY
      strobeBlueMats.push(mat)
    }
  }

  const cruiserFullPools = Array.from(extractGltfPoolsPreserveMaps(cruiserGltf.scene, CAP_CRUISER, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false, onMaterial: configureMat,
  }).values())
  disposeGltfGeometriesOnly(cruiserGltf.scene)
  const cruiserLod1Pools = extractLod1PoolsSharingMaterials(cruiserLod1Gltf.scene, CAP_CRUISER, scene, cruiserFullPools, { nameSuffix: '_lod1' })

  const vcpdFullPools = Array.from(extractGltfPoolsPreserveMaps(vcpdGltf.scene, CAP_VCPD, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false, onMaterial: configureMat,
  }).values())
  disposeGltfGeometriesOnly(vcpdGltf.scene)
  const vcpdLod1Pools = extractLod1PoolsSharingMaterials(vcpdLod1Gltf.scene, CAP_VCPD, scene, vcpdFullPools, { nameSuffix: '_lod1' })

  const cruiserFull = splitPools(cruiserFullPools)
  const cruiserLod1 = splitPools(cruiserLod1Pools)
  const vcpdFull = splitPools(vcpdFullPools)
  const vcpdLod1 = splitPools(vcpdLod1Pools)
  const allPools: THREE.InstancedMesh[] = [...cruiserFullPools, ...cruiserLod1Pools, ...vcpdFullPools, ...vcpdLod1Pools]

  const groundLights = createGroundLightPool(CAP_GROUND_LIGHTS, scene)
  const contactShadows = createContactShadowPool(CAP_CONTACT_SHADOWS, scene)

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color()
  const tmpNeutral = new THREE.Color(1, 1, 1), tmpDisabled = new THREE.Color(0.46, 0.46, 0.48)

  let useLod1 = false, allowContactShadows = true, allowGroundLights = true
  let curTick = 0, curNight = 0
  let cruiserCount = 0, vcpdCount = 0, sirenCount = 0
  let anyLit = false, anyBraking = false
  let shadowCount = 0, lightCount = 0

  const handleCruiser: InstanceHandler = (buf, o) => {
    if (cruiserCount >= CAP_CRUISER) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const flags = Math.round(buf[o + 13])
    const lit = (flags & FLAG_EMISSIVE) !== 0
    const braking = (flags & FLAG_BRAKING) !== 0
    if (lit) anyLit = true
    if (braking) anyBraking = true
    const px = buf[o + 1], pz = buf[o + 3], yaw = buf[o + 4]
    const disabled = (flags & FLAG_TRAFFIC_DISABLED) !== 0
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    const set = useLod1 ? cruiserLod1 : cruiserFull
    for (let i = 0; i < set.all.length; i++) {
      const p = set.all[i]
      p.setMatrixAt(cruiserCount, tmpMat)
      if (isBodyMesh(p.name)) p.setColorAt(cruiserCount, tmpColor)
      else p.setColorAt(cruiserCount, disabled ? tmpDisabled : tmpNeutral)
    }
    if (allowContactShadows && shadowCount < CAP_CONTACT_SHADOWS) {
      contactShadows.setShadow(shadowCount++, px, 0.025, pz, yaw, 2.25, 4.95, 0.54)
    }
    if (allowGroundLights && lit && curNight > 0.08 && lightCount < CAP_GROUND_LIGHTS) {
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
      groundLights.setLightPool(lightCount++, px + fx * 3.1, 0.028, pz + fz * 3.1, 4.2, 0xffe0b0, 0.42 * curNight)
    }
    cruiserCount++
  }

  const handleVcpd: InstanceHandler = (buf, o) => {
    if (vcpdCount >= CAP_VCPD) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const flags = Math.round(buf[o + 13])
    const lit = (flags & FLAG_EMISSIVE) !== 0
    const braking = (flags & FLAG_BRAKING) !== 0
    const siren = (flags & FLAG_TRAFFIC_SIREN) !== 0
    if (lit) anyLit = true
    if (braking) anyBraking = true
    const px = buf[o + 1], pz = buf[o + 3], yaw = buf[o + 4]
    const disabled = (flags & FLAG_TRAFFIC_DISABLED) !== 0
    const set = useLod1 ? vcpdLod1 : vcpdFull
    for (let i = 0; i < set.nonStrobe.length; i++) {
      const p = set.nonStrobe[i]
      p.setMatrixAt(vcpdCount, tmpMat)
      p.setColorAt(vcpdCount, disabled ? tmpDisabled : tmpNeutral)
    }
    if (siren) {
      for (let i = 0; i < set.strobeRed.length; i++) set.strobeRed[i].setMatrixAt(sirenCount, tmpMat)
      for (let i = 0; i < set.strobeBlue.length; i++) set.strobeBlue[i].setMatrixAt(sirenCount, tmpMat)
      sirenCount++
      if (allowGroundLights && lightCount < CAP_GROUND_LIGHTS) {
        const redPhase = (Math.floor(curTick / 9) % 2) === 0
        groundLights.setLightPool(lightCount++, px, 0.032, pz, 6.2, redPhase ? STROBE_RED_HEX : STROBE_BLUE_HEX, 0.72)
      }
    } else if (allowGroundLights && lit && curNight > 0.08 && lightCount < CAP_GROUND_LIGHTS) {
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
      groundLights.setLightPool(lightCount++, px + fx * 3.2, 0.028, pz + fz * 3.2, 4.4, 0xffe0b0, 0.44 * curNight)
    }
    if (allowContactShadows && shadowCount < CAP_CONTACT_SHADOWS) {
      contactShadows.setShadow(shadowCount++, px, 0.025, pz, yaw, 2.35, 5.25, 0.56)
    }
    vcpdCount++
  }

  return {
    id: 'vice-traffic',
    handlers: [
      [MESH_VICE_CRUISER, handleCruiser],
      [MESH_VCPD_CRUISER, handleVcpd],
    ],
    trackedTextures,
    beginFrame(atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      curTick = telemetry.tick
      curNight = Math.max(0, Math.min(1, atmosphere.headlightIntensity))
      cruiserCount = 0; vcpdCount = 0; sirenCount = 0
      anyLit = false; anyBraking = false
      shadowCount = 0; lightCount = 0
    },
    endFrame() {
      for (let i = 0; i < allPools.length; i++) allPools[i].count = 0
      const cSet = useLod1 ? cruiserLod1 : cruiserFull
      const vSet = useLod1 ? vcpdLod1 : vcpdFull
      for (let i = 0; i < cSet.all.length; i++) cSet.all[i].count = cruiserCount
      for (let i = 0; i < vSet.nonStrobe.length; i++) vSet.nonStrobe[i].count = vcpdCount
      if (sirenCount > 0) {
        for (let i = 0; i < vSet.strobeRed.length; i++) vSet.strobeRed[i].count = sirenCount
        for (let i = 0; i < vSet.strobeBlue.length; i++) vSet.strobeBlue[i].count = sirenCount
        const redPhase = (Math.floor(curTick / 9) % 2) === 0
        for (const m of strobeRedMats) m.emissiveIntensity = redPhase ? STROBE_ON_INTENSITY : STROBE_OFF_INTENSITY
        for (const m of strobeBlueMats) m.emissiveIntensity = redPhase ? STROBE_OFF_INTENSITY : STROBE_ON_INTENSITY
      } else {
        for (const m of strobeRedMats) m.emissiveIntensity = 0.0
        for (const m of strobeBlueMats) m.emissiveIntensity = 0.0
      }

      const detailI = anyLit ? Math.max(anyBraking ? 2.6 : 0.0, 2.2 * Math.max(0.25, curNight)) : (anyBraking ? 2.2 : 0.0)
      for (const m of detailMats) m.emissiveIntensity = detailI

      contactShadows.setCount(allowContactShadows ? shadowCount : 0)
      groundLights.setCount(allowGroundLights ? lightCount : 0)
      flushMeshPools(allPools)
    },
    applyQuality(tier: QualityTier) {
      useLod1 = tier === 'low'
      allowContactShadows = tier !== 'low'
      allowGroundLights = tier !== 'low'
      const castHi = tier === 'high'
      for (let i = 0; i < cruiserFullPools.length; i++) {
        cruiserFullPools[i].castShadow = castHi && isBodyMesh(cruiserFullPools[i].name)
        cruiserFullPools[i].receiveShadow = tier !== 'low'
      }
      for (let i = 0; i < vcpdFullPools.length; i++) {
        vcpdFullPools[i].castShadow = castHi && isBodyMesh(vcpdFullPools[i].name)
        vcpdFullPools[i].receiveShadow = tier !== 'low'
      }
      for (let i = 0; i < cruiserLod1Pools.length; i++) cruiserLod1Pools[i].castShadow = false
      for (let i = 0; i < vcpdLod1Pools.length; i++) vcpdLod1Pools[i].castShadow = false
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>()
      for (const p of allPools) {
        scene.remove(p)
        if (!disposedGeos.has(p.geometry)) {
          disposedGeos.add(p.geometry)
          p.geometry.dispose()
        }
      }
      for (const m of ownedMaterials) m.dispose()
      for (const t of trackedTextures) t.dispose()
      groundLights.dispose()
      contactShadows.dispose()
    },
  }
}
