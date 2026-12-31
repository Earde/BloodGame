import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE, FLAG_SHINY } from '../../engine/abi'
import {
  createGroundLightPool,
  createLocalLightManager,
  type LocalLightSource,
} from '../../engine/local-lights'
import { collectMaterialTextures, disposeGltfScene } from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type {
  AtmosphereState,
  InstanceHandler,
  RenderSlice,
  SliceContext,
} from '../../engine/slice'
import type { SimTelemetry } from '../../engine/wasm'
import {
  MESH_SECURITY_DOOR,
  MESH_SPARK,
  MESH_STASH_CRATE,
  MESH_STASH_HOUSE,
  MESH_WEAPON_PICKUP,
} from '../world-abi'
import { createSparkPool } from './sparks'

const FIXED_DT_SEC = 0.016
const LAMP_BULB_COLOR_ON = 0xffdca0
const LAMP_BULB_COLOR_OFF = 0x7d7568
const LAMP_WARM_HEX = 0xffc66e
const LAMP_POINT_INTENSITY_CLOSED = 6.5
const LAMP_POINT_DISTANCE_CLOSED = 3.2
const LAMP_POINT_INTENSITY_OPEN = 11.5
const LAMP_POINT_DISTANCE_OPEN = 9.5
const LAMP_POOL_RADIUS_CLOSED = 1.45
const LAMP_POOL_RADIUS_OPEN = 2.65
const LAMP_POOL_INTENSITY_CLOSED = 0.48
const LAMP_POOL_INTENSITY_OPEN = 0.62
const LAMP_BULB_EMISSIVE_ON = 1.95

const DOOR_LED_CRACKING = 0xff9d20
const DOOR_LED_OPEN = 0x1ee078
const DOOR_LED_INTENSITY = 3.8

const CRATE_LED_ON_BASE = 0x2ce082
const CRATE_LED_ON_EMISSIVE = 0x2fe0a4
const CRATE_LED_OFF_BASE = 0x222a27
const CRATE_LED_INTENSITY_ON = 3.6

type PbrMaterial = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial

function isPbrMaterial(mat: THREE.Material): mat is PbrMaterial {
  return mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial
}

function prepareGltfMaterials(
  root: THREE.Object3D,
  ctx: SliceContext,
  trackedTextures: THREE.Texture[],
  seenMaterials: Set<THREE.Material>,
  shadowMeshes: THREE.Mesh[],
  skipShadowNames?: ReadonlySet<string>,
): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const isShadowSkipped = skipShadowNames?.has(obj.name) ?? false
    obj.castShadow = !isShadowSkipped
    obj.receiveShadow = !isShadowSkipped
    if (!isShadowSkipped) shadowMeshes.push(obj)
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    const hasBakeVcol = Boolean(obj.geometry.getAttribute('color'))
    for (const mat of mats) {
      if (hasBakeVcol) {
        mat.vertexColors = false
        mat.userData.hasBakeVcol = true
      }
      if (seenMaterials.has(mat)) continue
      seenMaterials.add(mat)
      if (isPbrMaterial(mat)) collectMaterialTextures(mat, ctx.maxAniso, trackedTextures)
      ctx.setupMaterial(mat)
    }
  })
}

function findMeshMaterial(root: THREE.Object3D, meshName: string): PbrMaterial | null {
  const obj = root.getObjectByName(meshName)
  if (!(obj instanceof THREE.Mesh)) return null
  const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material
  return mat && isPbrMaterial(mat) ? mat : null
}

export async function createInteractionsSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const [houseGltf, doorGltf, crateGltf, rifleGltf] = await Promise.all([
    gltfLoader.loadAsync('./assets/stash_house.glb'),
    gltfLoader.loadAsync('./assets/security_door.glb'),
    gltfLoader.loadAsync('./assets/stash_crate.glb'),
    gltfLoader.loadAsync('./assets/weapon_rifle.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const seenMaterials = new Set<THREE.Material>()
  const shadowMeshes: THREE.Mesh[] = []

  const stashHouseGroup = new THREE.Group()
  stashHouseGroup.name = 'stash_house_root'
  stashHouseGroup.visible = false
  stashHouseGroup.add(houseGltf.scene)
  ctx.scene.add(stashHouseGroup)
  prepareGltfMaterials(houseGltf.scene, ctx, trackedTextures, seenMaterials, shadowMeshes, new Set(['lockup_glass', 'lockup_lamp_bulb']))

  const lockupGlassMat = findMeshMaterial(houseGltf.scene, 'lockup_glass')
  if (lockupGlassMat) {
    lockupGlassMat.color.setHex(0x0e2034)
    lockupGlassMat.transparent = true
    lockupGlassMat.opacity = 0.64
    lockupGlassMat.depthWrite = false
    lockupGlassMat.roughness = 0.02
    lockupGlassMat.metalness = 0.42
    lockupGlassMat.side = THREE.FrontSide
    lockupGlassMat.envMapIntensity = 3.2
    if (lockupGlassMat instanceof THREE.MeshPhysicalMaterial) {
      lockupGlassMat.transmission = 0
      lockupGlassMat.ior = 1.52
      lockupGlassMat.clearcoat = 1.0
      lockupGlassMat.clearcoatRoughness = 0.02
    }
    lockupGlassMat.needsUpdate = true
  }

  const lampBulbObj = houseGltf.scene.getObjectByName('lockup_lamp_bulb')
  const lampBulbMat = findMeshMaterial(houseGltf.scene, 'lockup_lamp_bulb')
  const lampBulbLocal = new THREE.Vector3(0.0, 2.435, 0.0)
  if (lampBulbObj instanceof THREE.Mesh) {
    lampBulbObj.geometry.computeBoundingBox()
    if (lampBulbObj.geometry.boundingBox) lampBulbObj.geometry.boundingBox.getCenter(lampBulbLocal)
  }
  if (lampBulbMat) {
    lampBulbMat.emissive.setHex(LAMP_WARM_HEX)
    lampBulbMat.emissiveIntensity = 0.0
  }

  const lightManager = createLocalLightManager(ctx.scene, 1)
  const groundPool = createGroundLightPool(1, ctx.scene)
  const interiorLightSrc: LocalLightSource = { x: 0, y: lampBulbLocal.y, z: 0, color: LAMP_WARM_HEX, intensity: 0, distance: LAMP_POINT_DISTANCE_CLOSED, decay: 2 }
  const lightSources: LocalLightSource[] = [interiorLightSrc]
  const lightFocusPos = new THREE.Vector3()

  const doorGroup = new THREE.Group()
  doorGroup.name = 'security_door_root'
  doorGroup.visible = false
  doorGroup.add(doorGltf.scene)
  ctx.scene.add(doorGroup)
  const doorShadowMeshes: THREE.Mesh[] = []
  prepareGltfMaterials(doorGltf.scene, ctx, trackedTextures, seenMaterials, doorShadowMeshes, new Set(['door_keypad_led']))

  const doorPadlock = doorGltf.scene.getObjectByName('door_padlock') ?? null
  const doorLedMat = findMeshMaterial(doorGltf.scene, 'door_keypad_led')
  if (doorLedMat) {
    doorLedMat.color.setRGB(0.0, 0.0, 0.0, THREE.LinearSRGBColorSpace)
    doorLedMat.roughness = 1.0
    doorLedMat.metalness = 0.0
    doorLedMat.envMapIntensity = 0.0
    doorLedMat.emissive.setRGB(1.0, 0.0, 0.0, THREE.LinearSRGBColorSpace)
    doorLedMat.emissiveIntensity = DOOR_LED_INTENSITY
    doorLedMat.toneMapped = false
    doorLedMat.needsUpdate = true
  }

  const crateGroup = new THREE.Group()
  crateGroup.name = 'stash_crate_root'
  crateGroup.visible = false
  crateGroup.add(crateGltf.scene)
  ctx.scene.add(crateGroup)
  prepareGltfMaterials(crateGltf.scene, ctx, trackedTextures, seenMaterials, shadowMeshes, new Set(['crate_body', 'crate_lid', 'crate_latch_led']))

  const crateLid = crateGltf.scene.getObjectByName('crate_lid') ?? null
  const crateLedMat = findMeshMaterial(crateGltf.scene, 'crate_latch_led')
  if (crateLedMat) {
    crateLedMat.emissive.setHex(CRATE_LED_ON_EMISSIVE)
    crateLedMat.emissiveIntensity = 0.0
    crateLedMat.toneMapped = false
  }

  prepareGltfMaterials(rifleGltf.scene, ctx, trackedTextures, seenMaterials, shadowMeshes, new Set(['weapon_rifle_body']))
  const pickupGroup = new THREE.Group()
  pickupGroup.name = 'weapon_pickup_root'
  pickupGroup.visible = false
  pickupGroup.add(rifleGltf.scene.clone(true))
  ctx.scene.add(pickupGroup)

  const sparks = createSparkPool(ctx.scene, ctx.camera)
  trackedTextures.push(sparks.texture)

  let currentTick = 0
  let isLowQuality = false
  let houseVisible = false
  let houseLightOn = false
  let doorVisible = false
  let doorIsOpen = false
  let crateVisible = false
  let pickupVisible = false
  const _lampWorld = new THREE.Vector3()

  const handleStashHouse: InstanceHandler = (buf, o) => {
    houseVisible = true
    const px = buf[o + 1], py = buf[o + 2], pz = buf[o + 3], yaw = buf[o + 4]
    stashHouseGroup.position.set(px, py, pz)
    stashHouseGroup.rotation.set(0, yaw, 0, 'YXZ')
    stashHouseGroup.scale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    houseLightOn = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw)
    _lampWorld.set(px + lampBulbLocal.x * cosY + lampBulbLocal.z * sinY, py + lampBulbLocal.y, pz - lampBulbLocal.x * sinY + lampBulbLocal.z * cosY)
    lightFocusPos.set(px, py + 1.2, pz)
    interiorLightSrc.x = _lampWorld.x; interiorLightSrc.y = _lampWorld.y; interiorLightSrc.z = _lampWorld.z
    interiorLightSrc.intensity = houseLightOn ? LAMP_POINT_INTENSITY_CLOSED : 0
  }

  const handleSecurityDoor: InstanceHandler = (buf, o) => {
    doorVisible = true
    doorGroup.position.set(buf[o + 1], buf[o + 2], buf[o + 3])
    doorGroup.rotation.set(0, buf[o + 4], 0, 'YXZ')
    doorGroup.scale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    const flags = Math.round(buf[o + 13])
    if (doorPadlock) doorPadlock.visible = (flags & FLAG_SHINY) !== 0
    const doorState = (flags >> 4) & 0x0f
    doorIsOpen = doorState >= 2
    if (doorLedMat) {
      if (doorState === 0) {
        doorLedMat.color.setRGB(0.0, 0.0, 0.0, THREE.LinearSRGBColorSpace)
        doorLedMat.emissive.setRGB(1.0, 0.0, 0.0, THREE.LinearSRGBColorSpace)
        doorLedMat.emissiveIntensity = DOOR_LED_INTENSITY
      } else {
        const baseHex = doorState === 1 ? 0xcc7410 : 0x169c54
        const ledHex = doorState === 1 ? DOOR_LED_CRACKING : DOOR_LED_OPEN
        doorLedMat.color.setHex(baseHex)
        doorLedMat.emissive.setHex(ledHex)
        doorLedMat.emissiveIntensity = 3.6
      }
    }
  }

  const handleStashCrate: InstanceHandler = (buf, o) => {
    crateVisible = true
    crateGroup.position.set(buf[o + 1], buf[o + 2], buf[o + 3])
    crateGroup.rotation.set(0, buf[o + 4], 0, 'YXZ')
    crateGroup.scale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    if (crateLid) crateLid.rotation.x = buf[o + 5]
    if (crateLedMat) {
      const stocked = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0
      crateLedMat.color.setHex(stocked ? CRATE_LED_ON_BASE : CRATE_LED_OFF_BASE)
      crateLedMat.emissive.setHex(CRATE_LED_ON_EMISSIVE)
      crateLedMat.emissiveIntensity = stocked ? CRATE_LED_INTENSITY_ON : 0.0
    }
  }

  const handleWeaponPickup: InstanceHandler = (buf, o) => {
    pickupVisible = true
    const simTime = currentTick * FIXED_DT_SEC
    pickupGroup.position.set(buf[o + 1], buf[o + 2] + Math.sin(simTime * 2.4) * 0.045, buf[o + 3])
    pickupGroup.rotation.set(0.08, buf[o + 4] + simTime * 1.15, 0.12, 'YXZ')
    pickupGroup.scale.set(buf[o + 7], buf[o + 8], buf[o + 9])
  }

  return {
    id: 'interactions',
    handlers: [
      [MESH_STASH_HOUSE, handleStashHouse],
      [MESH_SECURITY_DOOR, handleSecurityDoor],
      [MESH_STASH_CRATE, handleStashCrate],
      [MESH_WEAPON_PICKUP, handleWeaponPickup],
      [MESH_SPARK, sparks.handleSpark],
    ],
    trackedTextures,
    beginFrame(_atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      currentTick = telemetry.tick
      houseVisible = false; houseLightOn = false; doorVisible = false; doorIsOpen = false; crateVisible = false; pickupVisible = false
      interiorLightSrc.intensity = 0
      sparks.beginFrame()
    },
    endFrame() {
      stashHouseGroup.visible = houseVisible
      doorGroup.visible = doorVisible
      crateGroup.visible = crateVisible
      pickupGroup.visible = pickupVisible
      const lightActive = houseVisible && houseLightOn
      if (lampBulbMat) {
        lampBulbMat.color.setHex(lightActive ? LAMP_BULB_COLOR_ON : LAMP_BULB_COLOR_OFF)
        lampBulbMat.emissive.setHex(LAMP_WARM_HEX)
        lampBulbMat.emissiveIntensity = lightActive ? LAMP_BULB_EMISSIVE_ON : 0.0
      }
      if (doorIsOpen) {
        interiorLightSrc.x = _lampWorld.x; interiorLightSrc.y = _lampWorld.y; interiorLightSrc.z = _lampWorld.z
        interiorLightSrc.distance = LAMP_POINT_DISTANCE_OPEN
        interiorLightSrc.intensity = lightActive && !isLowQuality ? LAMP_POINT_INTENSITY_OPEN : 0
      } else {
        interiorLightSrc.x = stashHouseGroup.position.x - 0.15; interiorLightSrc.y = _lampWorld.y; interiorLightSrc.z = stashHouseGroup.position.z
        interiorLightSrc.distance = LAMP_POINT_DISTANCE_CLOSED
        interiorLightSrc.intensity = lightActive && !isLowQuality ? LAMP_POINT_INTENSITY_CLOSED : 0
      }
      lightManager.update(lightFocusPos, lightSources)
      if (lightActive) {
        const poolX = doorIsOpen ? stashHouseGroup.position.x + 1.35 : Math.min(_lampWorld.x, stashHouseGroup.position.x + 0.45)
        const poolZ = doorIsOpen ? stashHouseGroup.position.z : _lampWorld.z
        const poolR = doorIsOpen ? LAMP_POOL_RADIUS_OPEN : LAMP_POOL_RADIUS_CLOSED
        const poolIntensity = doorIsOpen ? LAMP_POOL_INTENSITY_OPEN : LAMP_POOL_INTENSITY_CLOSED
        groundPool.setLightPool(0, poolX, stashHouseGroup.position.y + 0.045, poolZ, poolR, LAMP_WARM_HEX, poolIntensity)
        groundPool.setCount(1)
      } else {
        groundPool.setCount(0)
      }
      sparks.endFrame()
    },
    applyQuality(tier: QualityTier) {
      isLowQuality = tier === 'low'
      lightManager.setMaxActive(tier === 'low' ? 0 : 1)
      for (let i = 0; i < shadowMeshes.length; i++) {
        const m = shadowMeshes[i]
        m.castShadow = tier === 'high' || (tier === 'medium' && m.name.startsWith('lockup_walls'))
      }
      for (let i = 0; i < doorShadowMeshes.length; i++) doorShadowMeshes[i].castShadow = false
      pickupGroup.traverse((obj) => { if (obj instanceof THREE.Mesh) obj.castShadow = false })
    },
    dispose() {
      ctx.scene.remove(stashHouseGroup); ctx.scene.remove(doorGroup); ctx.scene.remove(crateGroup); ctx.scene.remove(pickupGroup)
      sparks.dispose()
      lightManager.dispose(); groundPool.dispose()
      for (const tex of trackedTextures) tex.dispose()
      disposeGltfScene(houseGltf.scene); disposeGltfScene(doorGltf.scene); disposeGltfScene(crateGltf.scene); disposeGltfScene(rifleGltf.scene)
    },
  }
}
