import * as THREE from 'three'
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { collectMaterialTextures } from './pool'

export interface SkinnedRigInstance {
  root: THREE.Object3D
  mixer: THREE.AnimationMixer
  actions: Map<string, THREE.AnimationAction>
  activeClip: string | null
  lastTick: number
  skinnedMeshes: THREE.SkinnedMesh[]
  meshesByName: Map<string, THREE.Mesh>
}

export interface HandItemController {
  group: THREE.Group
  setSlot: (slot: number) => void
  dispose: () => void
}

function isBone(obj: THREE.Object3D): obj is THREE.Bone {
  return Boolean((obj as THREE.Bone).isBone)
}

/**
 * Attaches pre-cloned item/weapon objects onto a skeleton bone (exact or suffix name match).
 * Toggling slots only flips `.visible` with zero per-frame allocations.
 */
export function attachHandItem(
  rig: SkinnedRigInstance,
  boneName: string,
  items: Readonly<Record<number, THREE.Object3D>>,
): HandItemController {
  let handBone: THREE.Bone | null = null
  rig.root.traverse((obj) => {
    if (handBone) return
    if (isBone(obj) && (obj.name === boneName || obj.name.endsWith(boneName))) {
      handBone = obj
    }
  })

  const group = new THREE.Group()
  group.name = `hand_items_${boneName}`

  const entries: Array<{ slot: number; object: THREE.Object3D }> = []
  for (const [key, obj] of Object.entries(items)) {
    const slot = Number(key)
    obj.visible = false
    group.add(obj)
    entries.push({ slot, object: obj })
  }

  if (handBone) {
    ;(handBone as THREE.Bone).add(group)
  }

  let activeSlot = 0
  return {
    group,
    setSlot(slot: number) {
      if (slot === activeSlot) return
      activeSlot = slot
      for (let i = 0; i < entries.length; i++) {
        entries[i].object.visible = entries[i].slot === slot
      }
    },
    dispose() {
      group.removeFromParent()
      entries.length = 0
    },
  }
}

export interface SkinnedCharacterPoolOptions {
  capacity: number
  scene: THREE.Scene
  setupMaterial?: (mat: THREE.Material) => void
  cloneMaterialsPerInstance?: boolean
  tintMeshNames?: readonly string[]
  castShadow?: boolean
  receiveShadow?: boolean
  maxAniso?: number
  trackedTextures?: THREE.Texture[]
  onMaterial?: (mat: THREE.Material, meshName: string, instanceIndex: number) => void
}

export interface SkinnedCharacterPool {
  slots: SkinnedRigInstance[]
  clipNames: string[]
  setSlotCount: (count: number) => void
  dispose: () => void
}

/**
 * Computes a world-space bounding box over posed SkinnedMesh vertices (or regular meshes),
 * accounting for active skeleton transforms rather than stale bind-pose geometry boxes.
 */
export function computeSkinnedBounds(root: THREE.Object3D, outBox = new THREE.Box3()): THREE.Box3 {
  outBox.makeEmpty()
  root.updateMatrixWorld(true)
  const tmp = new THREE.Vector3()
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj instanceof THREE.SkinnedMesh) {
      obj.skeleton.update()
      const pos = obj.geometry.attributes.position
      if (!pos) return
      const step = pos.count > 2500 ? Math.ceil(pos.count / 2500) : 1
      for (let i = 0; i < pos.count; i += step) {
        tmp.fromBufferAttribute(pos, i)
        obj.applyBoneTransform(i, tmp)
        tmp.applyMatrix4(obj.matrixWorld)
        outBox.expandByPoint(tmp)
      }
      return
    }
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox()
    if (obj.geometry.boundingBox) {
      const box = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld)
      outBox.union(box)
    }
  })
  return outBox
}

/**
 * Pre-allocates a pool of SkeletonUtils-cloned skinned character rigs with independent
 * AnimationMixers, optional per-instance material cloning for tintable submeshes, and
 * clean teardown disposal.
 */
export function createSkinnedCharacterPool(
  sourceScene: THREE.Object3D,
  animations: readonly THREE.AnimationClip[],
  opts: SkinnedCharacterPoolOptions,
): SkinnedCharacterPool {
  const slots: SkinnedRigInstance[] = []
  const ownedMaterials: THREE.Material[] = []
  const sharedClonedMats = new Map<THREE.Material, THREE.Material>()
  const tintSet = new Set(opts.tintMeshNames ?? [])
  const maxAniso = opts.maxAniso ?? 8
  const clipNames = animations.map((c) => c.name)

  const registerMat = (orig: THREE.Material, meshName: string, slotIdx: number): THREE.Material => {
    const shouldCloneForSlot = Boolean(opts.cloneMaterialsPerInstance) || tintSet.has(meshName)
    let mat: THREE.Material
    if (shouldCloneForSlot) {
      mat = orig.clone()
      ownedMaterials.push(mat)
    } else {
      const cached = sharedClonedMats.get(orig)
      if (cached) return cached
      mat = orig.clone()
      sharedClonedMats.set(orig, mat)
      ownedMaterials.push(mat)
    }
    if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
      if (opts.trackedTextures) collectMaterialTextures(mat, maxAniso, opts.trackedTextures)
    }
    opts.setupMaterial?.(mat)
    opts.onMaterial?.(mat, meshName, slotIdx)
    return mat
  }

  for (let i = 0; i < opts.capacity; i++) {
    const root = cloneSkeleton(sourceScene)
    root.name = `character_rig_slot_${i}`
    root.visible = false
    const skinnedMeshes: THREE.SkinnedMesh[] = []
    const meshesByName = new Map<string, THREE.Mesh>()

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      obj.castShadow = opts.castShadow ?? true
      obj.receiveShadow = opts.receiveShadow ?? true
      obj.frustumCulled = false
      const hasBakeVcol = Boolean(obj.geometry.getAttribute('color'))
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => {
          const next = registerMat(m, obj.name, i)
          if (hasBakeVcol) {
            next.vertexColors = false
            next.userData.hasBakeVcol = true
          }
          return next
        })
      } else {
        const next = registerMat(obj.material, obj.name, i)
        if (hasBakeVcol) {
          next.vertexColors = false
          next.userData.hasBakeVcol = true
        }
        obj.material = next
      }
      if (obj instanceof THREE.SkinnedMesh) skinnedMeshes.push(obj)
      if (obj.name) meshesByName.set(obj.name, obj)
    })

    const mixer = new THREE.AnimationMixer(root)
    const actions = new Map<string, THREE.AnimationAction>()
    for (const clip of animations) {
      const action = mixer.clipAction(clip)
      action.enabled = true
      actions.set(clip.name, action)
    }

    opts.scene.add(root)
    slots.push({
      root,
      mixer,
      actions,
      activeClip: null,
      lastTick: -1,
      skinnedMeshes,
      meshesByName,
    })
  }

  return {
    slots,
    clipNames,
    setSlotCount(count: number) {
      const active = Math.max(0, Math.min(slots.length, count))
      for (let i = 0; i < slots.length; i++) {
        slots[i].root.visible = i < active
      }
    },
    dispose() {
      for (const s of slots) {
        s.mixer.stopAllAction()
        s.mixer.uncacheRoot(s.root)
        opts.scene.remove(s.root)
      }
      for (const m of ownedMaterials) m.dispose()
      sharedClonedMats.clear()
    },
  }
}

export interface UpdateRigAnimationOptions {
  clipName: string
  tick: number
  timeScale?: number
  fadeDurationSec?: number
  loopOnce?: boolean
  fixedDtSec?: number
}

/**
 * Advances a rig's AnimationMixer strictly from deterministic Blood simulation ticks
 * (zero `performance.now()` / wall-clock drift) with smooth cross-fades between clips.
 */
export function updateRigAnimation(rig: SkinnedRigInstance, opts: UpdateRigAnimationOptions): void {
  const fixedDt = opts.fixedDtSec ?? 0.016
  const fade = opts.fadeDurationSec ?? 0.16
  const target = rig.actions.get(opts.clipName) ?? rig.actions.values().next().value
  if (!target) return

  const isReset = rig.lastTick >= 0 && opts.tick < rig.lastTick
  if (isReset) {
    rig.mixer.stopAllAction()
    rig.activeClip = null
  }

  if (isReset || rig.activeClip !== opts.clipName) {
    const prev = rig.activeClip ? rig.actions.get(rig.activeClip) : undefined
    target.reset()
    target.enabled = true
    target.setEffectiveWeight(1.0)
    if (opts.loopOnce) {
      target.setLoop(THREE.LoopOnce, 1)
      target.clampWhenFinished = true
    } else {
      target.setLoop(THREE.LoopRepeat, Infinity)
      target.clampWhenFinished = false
    }
    target.play()
    if (!isReset && prev && prev !== target && fade > 0.0) {
      prev.crossFadeTo(target, fade, false)
    } else if (!isReset && prev && prev !== target) {
      prev.stop()
    }
    rig.activeClip = opts.clipName
  }

  target.timeScale = opts.timeScale ?? 1.0

  if (isReset || rig.lastTick < 0) {
    rig.lastTick = opts.tick
    rig.mixer.update(0.0)
    return
  }

  const deltaTicks = opts.tick - rig.lastTick
  rig.lastTick = opts.tick
  if (deltaTicks === 0) return

  const dt = deltaTicks > 0 ? Math.min(0.25, deltaTicks * fixedDt) : 0.0
  rig.mixer.update(dt)
}
