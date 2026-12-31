import * as THREE from 'three'

export interface WarmupOptions {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  render: () => void
  textures: Iterable<THREE.Texture>
  onProgress?: (progress01: number, label: string) => void
}

interface SavedVisibility {
  obj: THREE.Object3D
  visible: boolean
}

interface SavedInstancedMesh {
  mesh: THREE.InstancedMesh
  count: number
  savedM0: Float32Array
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()))

function shouldSkipSubtree(obj: THREE.Object3D): boolean {
  return obj.name === 'lookdev_calibration_rig' || obj.userData?.skipWarmup === true
}

/**
 * Pre-uploads textures and compiles all reachable scene/shadow/post-FX shaders
 * behind the loading screen so gameplay never stalls on first reveal or drift.
 * Never mutates light visibility so active NUM_POINT_LIGHTS stays tier-locked.
 */
export async function warmupGpuResources(opts: WarmupOptions): Promise<void> {
  const { renderer, scene, camera, textures, onProgress } = opts
  const texList = Array.from(textures)
  const batchSize = 6

  onProgress?.(0.02, 'UPLOADING GPU TEXTURES...')
  for (let i = 0; i < texList.length; i += batchSize) {
    const end = Math.min(texList.length, i + batchSize)
    for (let j = i; j < end; j++) {
      const tex = texList[j]
      if (!tex) continue
      const isData = Boolean((tex as THREE.DataTexture).isDataTexture)
      if (!tex.image && !isData) continue
      try {
        renderer.initTexture(tex)
      } catch {
        // Ignore unready/procedural textures; Three.js will upload safely on draw.
      }
    }
    const frac = texList.length > 0 ? end / texList.length : 1
    onProgress?.(0.45 * frac, 'UPLOADING GPU TEXTURES...')
    await nextFrame()
  }

  const savedVis: SavedVisibility[] = []
  const savedInstances: SavedInstancedMesh[] = []
  const tmpTarget = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpScale = new THREE.Vector3(0.0001, 0.0001, 0.0001)
  const tmpQuat = new THREE.Quaternion()
  camera.getWorldDirection(tmpTarget)
  tmpTarget.multiplyScalar(2.0).add(camera.position)
  tmpMat.compose(tmpTarget, tmpQuat, tmpScale)

  const collect = (obj: THREE.Object3D): void => {
    if (shouldSkipSubtree(obj)) return
    if ((obj as THREE.Light).isLight) return
    if (!obj.visible) {
      savedVis.push({ obj, visible: false })
      obj.visible = true
    }
    if (obj instanceof THREE.InstancedMesh && obj.count === 0 && obj.instanceMatrix.count > 0) {
      const arr = obj.instanceMatrix.array as Float32Array
      const savedM0 = new Float32Array(16)
      savedM0.set(arr.subarray(0, 16))
      savedInstances.push({ mesh: obj, count: 0, savedM0 })
      obj.setMatrixAt(0, tmpMat)
      obj.count = 1
      obj.instanceMatrix.needsUpdate = true
    }
    const children = obj.children
    for (let i = 0; i < children.length; i++) collect(children[i])
  }

  try {
    collect(scene)
    onProgress?.(0.55, 'COMPILING SHADERS...')
    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(scene, camera)
    } else {
      renderer.compile(scene, camera)
    }
    onProgress?.(0.85, 'WARMING UP SHADOWS & POST-FX...')
    await nextFrame()
    opts.render()
  } finally {
    for (let i = 0; i < savedInstances.length; i++) {
      const entry = savedInstances[i]
      const arr = entry.mesh.instanceMatrix.array as Float32Array
      arr.set(entry.savedM0, 0)
      entry.mesh.count = entry.count
      entry.mesh.instanceMatrix.needsUpdate = true
    }
    for (let i = savedVis.length - 1; i >= 0; i--) {
      savedVis[i].obj.visible = savedVis[i].visible
    }
  }

  onProgress?.(1.0, 'ENTERING VICE COAST...')
}
