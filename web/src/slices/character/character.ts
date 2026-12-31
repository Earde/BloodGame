import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE, FLAG_SHINY, MAX_PLAYERS } from '../../engine/abi'
import {
  attachHandItem,
  createSkinnedCharacterPool,
  type HandItemController,
  updateRigAnimation,
} from '../../engine/character-rig'
import { createContactShadowPool } from '../../engine/decals'
import { collectMaterialTextures, disposeGltfScene } from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { applyWrapDiffusePatch } from '../../engine/surface-patches'
import type { SimTelemetry } from '../../engine/wasm'
import { MESH_CHARACTER } from '../world-abi'

const FIXED_DT_SEC = 0.016
const WATCH_EMISSIVE_HEX = 0x3edbd4
const WATCH_NIGHT_INTENSITY = 4.8

const ANIM_IDLE = 0
const ANIM_WALK = 1
const ANIM_JOG = 2
const ANIM_RUN = 3
const ANIM_JUMP = 4
const ANIM_CROUCH = 5
const ANIM_DRIVE = 6
const ANIM_EMOTE = 7
const ANIM_AIM = 8
const ANIM_INTERACT = 9

const WEAPON_PISTOL = 1
const WEAPON_CROWBAR = 2
const WEAPON_RIFLE = 3

// Weapon GLBs face -Z with +Y up and palm grip at origin.
// In protagonist.glb RightHand Aim pose: bone +X = world +Y (up), +Y = world -Z (fwd), +Z = world -X (left).
const HAND_ITEM_QUAT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, -1, 0),
  ),
)
const HAND_PALM_OFFSET_Y = 0.05

type PbrMaterial = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial

function isPbrMaterial(mat: THREE.Material): mat is PbrMaterial {
  return mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

interface ClipSpec {
  clipName: string
  timeScale: number
  fadeDurationSec: number
}

function resolveClipSpec(animState: number, speedNorm: number, out: ClipSpec): void {
  switch (animState) {
    case ANIM_WALK:
      out.clipName = 'Walk'
      out.timeScale = clamp(0.78 + speedNorm * 0.65, 0.78, 1.25)
      out.fadeDurationSec = 0.16
      return
    case ANIM_JOG:
      out.clipName = 'Walk'
      out.timeScale = 1.35
      out.fadeDurationSec = 0.16
      return
    case ANIM_RUN:
      out.clipName = 'Run'
      out.timeScale = clamp(0.84 + speedNorm * 0.42, 0.84, 1.26)
      out.fadeDurationSec = 0.14
      return
    case ANIM_JUMP:
      out.clipName = 'Jump'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.10
      return
    case ANIM_CROUCH:
      out.clipName = 'Crouch'
      out.timeScale = speedNorm > 0.05 ? clamp(0.80 + speedNorm * 0.60, 0.80, 1.15) : 0.22
      out.fadeDurationSec = 0.14
      return
    case ANIM_DRIVE:
      out.clipName = 'Drive'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.08
      return
    case ANIM_EMOTE:
      out.clipName = 'Emote'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.16
      return
    case ANIM_AIM:
      out.clipName = 'Aim'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.10
      return
    case ANIM_INTERACT:
      out.clipName = 'Interact'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.14
      return
    case ANIM_IDLE:
    default:
      out.clipName = 'Idle'
      out.timeScale = 1.0
      out.fadeDurationSec = 0.18
  }
}

function createMuzzleFlashGroup(
  coneGeo: THREE.BufferGeometry,
  starGeo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  scale: number,
): THREE.Group {
  const group = new THREE.Group()
  group.name = 'muzzle_flash'
  group.position.set(x, y, z)
  group.scale.setScalar(scale)
  group.visible = false

  const cone = new THREE.Mesh(coneGeo, mat)
  cone.scale.set(0.55, 0.55, 2.2)
  cone.position.set(0, 0, -0.05)
  cone.castShadow = false
  cone.receiveShadow = false
  cone.frustumCulled = false
  group.add(cone)

  const starA = new THREE.Mesh(starGeo, mat)
  starA.scale.set(0.65, 1.85, 0.65)
  starA.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.25)
  starA.position.set(0, 0, -0.02)
  starA.castShadow = false
  starA.receiveShadow = false
  starA.frustumCulled = false
  group.add(starA)

  const starB = new THREE.Mesh(starGeo, mat)
  starB.scale.set(0.55, 1.65, 0.55)
  starB.rotation.set(Math.PI * 0.5, 0, -Math.PI * 0.25)
  starB.position.set(0, 0, -0.02)
  starB.castShadow = false
  starB.receiveShadow = false
  starB.frustumCulled = false
  group.add(starB)

  return group
}

export async function createCharacterSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const [gltf, pistolGltf, crowbarGltf, rifleGltf] = await Promise.all([
    gltfLoader.loadAsync('./assets/protagonist.glb'),
    gltfLoader.loadAsync('./assets/weapon_pistol.glb'),
    gltfLoader.loadAsync('./assets/weapon_crowbar.glb'),
    gltfLoader.loadAsync('./assets/weapon_rifle.glb'),
  ])
  const trackedTextures: THREE.Texture[] = []
  const jacketMats: Array<PbrMaterial | null> = new Array(MAX_PLAYERS).fill(null)
  const watchMats: Array<PbrMaterial | null> = new Array(MAX_PLAYERS).fill(null)

  const pool = createSkinnedCharacterPool(gltf.scene, gltf.animations, {
    capacity: MAX_PLAYERS,
    scene: ctx.scene,
    tintMeshNames: ['char_jacket'],
    castShadow: true,
    receiveShadow: true,
    maxAniso: ctx.maxAniso,
    setupMaterial: ctx.setupMaterial,
    trackedTextures,
    onMaterial(mat, meshName, instanceIndex) {
      if (!isPbrMaterial(mat)) return
      if (meshName === 'char_body') {
        // setupMaterial already ran in createSkinnedCharacterPool (CSM-first rule).
        applyWrapDiffusePatch(mat, {
          wrap: 0.32,
          rimStrength: 0.18,
          rimColor: 0xffe4b8,
          cacheKey: 'char-body-wrap',
        })
      } else if (meshName === 'char_jacket') {
        jacketMats[instanceIndex] = mat
      } else if (meshName === 'char_watch_glow') {
        mat.emissive.setHex(WATCH_EMISSIVE_HEX)
        mat.emissiveIntensity = 0.0
        watchMats[instanceIndex] = mat
      }
    },
  })

  // Ensure shared materials (like char_watch_glow) are mapped for every slot index.
  for (let i = 0; i < pool.slots.length; i++) {
    const rig = pool.slots[i]
    if (!jacketMats[i]) {
      const jm = rig.meshesByName.get('char_jacket')?.material
      if (jm && !Array.isArray(jm) && isPbrMaterial(jm)) jacketMats[i] = jm
    }
    if (!watchMats[i]) {
      const wm = rig.meshesByName.get('char_watch_glow')?.material
      if (wm && !Array.isArray(wm) && isPbrMaterial(wm)) watchMats[i] = wm
    }
  }

  // Pre-deduplicate watch materials once at init to avoid per-frame Set allocations.
  const uniqueWatchMats: PbrMaterial[] = []
  for (const wm of watchMats) {
    if (wm && !uniqueWatchMats.includes(wm)) uniqueWatchMats.push(wm)
  }

  // Clone weapons per player slot sharing patched materials and source geometries.
  const weaponMatCache = new Map<THREE.Material, THREE.Material>()
  const weaponOwnedMaterials: THREE.Material[] = []
  const weaponShadowMeshes: THREE.Mesh[] = []
  const registerWeaponMat = (orig: THREE.Material, hasBakeVcol: boolean): THREE.Material => {
    const cached = weaponMatCache.get(orig)
    if (cached) return cached
    const mat = orig.clone()
    if (isPbrMaterial(mat)) {
      mat.userData.hasBakeVcol = hasBakeVcol
      if (hasBakeVcol) mat.vertexColors = false
      collectMaterialTextures(mat, ctx.maxAniso, trackedTextures)
    }
    ctx.setupMaterial(mat)
    weaponMatCache.set(orig, mat)
    weaponOwnedMaterials.push(mat)
    return mat
  }

  const cloneWeapon = (source: THREE.Object3D): THREE.Object3D => {
    const clone = source.clone(true)
    clone.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      obj.castShadow = true
      obj.receiveShadow = true
      obj.frustumCulled = false
      const hasBakeVcol = Boolean(obj.geometry.getAttribute('color'))
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => registerWeaponMat(m, hasBakeVcol))
      } else {
        obj.material = registerWeaponMat(obj.material, hasBakeVcol)
      }
      weaponShadowMeshes.push(obj)
    })
    return clone
  }

  // Shared tiny muzzle-flash geometries & HDR emissive additive material.
  const muzzleConeGeo = new THREE.ConeGeometry(0.026, 0.13, 6)
  muzzleConeGeo.rotateX(-Math.PI * 0.5)
  muzzleConeGeo.translate(0, 0, -0.065)
  const muzzleStarGeo = new THREE.PlaneGeometry(0.11, 0.032)
  const muzzleMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 1.65, 0.6),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  })

  const handItems: HandItemController[] = []
  const pistolMuzzles: THREE.Group[] = []
  const rifleMuzzles: THREE.Group[] = []

  for (let i = 0; i < pool.slots.length; i++) {
    const pistolClone = cloneWeapon(pistolGltf.scene)
    const crowbarClone = cloneWeapon(crowbarGltf.scene)
    crowbarClone.rotation.set(0.45, 0.18, -0.42)
    crowbarClone.position.set(0.04, 0.02, -0.02)
    const rifleClone = cloneWeapon(rifleGltf.scene)

    const pistolMuzzle = createMuzzleFlashGroup(muzzleConeGeo, muzzleStarGeo, muzzleMat, 0, 0.0765, -0.19, 0.95)
    pistolClone.add(pistolMuzzle)
    pistolMuzzles.push(pistolMuzzle)

    const rifleMuzzle = createMuzzleFlashGroup(muzzleConeGeo, muzzleStarGeo, muzzleMat, 0, 0.0409, -0.89, 1.25)
    rifleClone.add(rifleMuzzle)
    rifleMuzzles.push(rifleMuzzle)

    const ctrl = attachHandItem(pool.slots[i], 'RightHand', {
      [WEAPON_PISTOL]: pistolClone,
      [WEAPON_CROWBAR]: crowbarClone,
      [WEAPON_RIFLE]: rifleClone,
    })
    ctrl.group.position.set(0, HAND_PALM_OFFSET_Y, 0)
    ctrl.group.quaternion.copy(HAND_ITEM_QUAT)
    handItems.push(ctrl)
  }

  const contactShadowPool = createContactShadowPool(MAX_PLAYERS, ctx.scene)
  const tmpClipSpec: ClipSpec = { clipName: 'Idle', timeScale: 1.0, fadeDurationSec: 0.18 }

  let shadowCount = 0
  let currentTick = 0
  const usedSlots: boolean[] = new Array(MAX_PLAYERS).fill(false)
  let anyWatchOn = false

  const handleCharacter: InstanceHandler = (buf, o) => {
    const px = buf[o + 1]
    const py = buf[o + 2]
    const pz = buf[o + 3]
    const yaw = buf[o + 4]
    const animState = Math.round(buf[o + 5])
    const speedNorm = clamp(buf[o + 6], 0.0, 1.0)
    const sx = buf[o + 7]
    const sy = buf[o + 8]
    const sz = buf[o + 9]
    const r = buf[o + 10]
    const g = buf[o + 11]
    const b = buf[o + 12]
    const flags = Math.round(buf[o + 13])
    const slotIdx = (flags >> 4) & 7
    if (slotIdx < 0 || slotIdx >= MAX_PLAYERS) return
    usedSlots[slotIdx] = true
    const rig = pool.slots[slotIdx]

    rig.root.position.set(px, py, pz)
    rig.root.rotation.set(0, yaw, 0, 'YXZ')
    rig.root.scale.set(sx, sy, sz)

    // Tint ONLY the shirt/jacket mesh (never skin, hair, eyes, or denim).
    const jMat = jacketMats[slotIdx]
    if (jMat) {
      jMat.color.setRGB(r, g, b, THREE.SRGBColorSpace)
    }

    if ((flags & FLAG_EMISSIVE) !== 0) anyWatchOn = true

    const equippedSlot = (flags >> 7) & 3
    const muzzleFlash = (flags & FLAG_SHINY) !== 0
    const visibleSlot = animState === ANIM_DRIVE ? 0 : equippedSlot
    handItems[slotIdx].setSlot(visibleSlot)
    pistolMuzzles[slotIdx].visible = muzzleFlash && visibleSlot === WEAPON_PISTOL
    rifleMuzzles[slotIdx].visible = muzzleFlash && visibleSlot === WEAPON_RIFLE

    resolveClipSpec(animState, speedNorm, tmpClipSpec)
    updateRigAnimation(rig, {
      clipName: tmpClipSpec.clipName,
      tick: currentTick,
      timeScale: tmpClipSpec.timeScale,
      fadeDurationSec: tmpClipSpec.fadeDurationSec,
      loopOnce: false,
      fixedDtSec: FIXED_DT_SEC,
    })

    // Circular ground contact shadow when on foot; hide while seated inside vehicle.
    if (animState !== ANIM_DRIVE) {
      const airborne = Math.max(0.0, py)
      const lift = airborne > 0.05 ? clamp((airborne - 0.05) / 1.4, 0.0, 1.0) : 0.0
      const diameter = 0.88 + lift * 0.34
      const alpha = Math.max(0.18, 0.62 * (1.0 - lift * 0.62))
      contactShadowPool.setShadow(shadowCount++, px, 0.024, pz, yaw, diameter, diameter, alpha)
    }
  }

  return {
    id: 'character',
    handlers: [[MESH_CHARACTER, handleCharacter]],
    trackedTextures,
    beginFrame(_atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      usedSlots.fill(false)
      shadowCount = 0
      anyWatchOn = false
      currentTick = telemetry.tick
    },
    endFrame() {
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const active = usedSlots[i]
        pool.slots[i].root.visible = active
        if (!active) {
          pistolMuzzles[i].visible = false
          rifleMuzzles[i].visible = false
        }
      }
      for (let i = 0; i < uniqueWatchMats.length; i++) {
        const wm = uniqueWatchMats[i]
        wm.emissive.setHex(WATCH_EMISSIVE_HEX)
        wm.emissiveIntensity = anyWatchOn ? WATCH_NIGHT_INTENSITY : 0.0
      }
      contactShadowPool.setCount(shadowCount)
    },
    applyQuality(tier: QualityTier) {
      const cast = tier !== 'low'
      for (const rig of pool.slots) {
        for (const [name, mesh] of rig.meshesByName.entries()) {
          mesh.castShadow = cast && (name === 'char_body' || name === 'char_jacket')
        }
      }
      for (let i = 0; i < weaponShadowMeshes.length; i++) {
        weaponShadowMeshes[i].castShadow = cast
      }
    },
    dispose() {
      for (let i = 0; i < handItems.length; i++) handItems[i].dispose()
      pool.dispose()
      contactShadowPool.dispose()
      muzzleConeGeo.dispose()
      muzzleStarGeo.dispose()
      muzzleMat.dispose()
      for (let i = 0; i < weaponOwnedMaterials.length; i++) weaponOwnedMaterials[i].dispose()
      weaponMatCache.clear()
      for (const tex of trackedTextures) tex.dispose()
      disposeGltfScene(gltf.scene)
      disposeGltfScene(pistolGltf.scene)
      disposeGltfScene(crowbarGltf.scene)
      disposeGltfScene(rifleGltf.scene)
    },
  }
}
