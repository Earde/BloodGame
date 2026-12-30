import * as THREE from 'three'

export interface MeshPoolOptions {
  castShadow?: boolean
  receiveShadow?: boolean
  frustumCulled?: boolean
  scene?: THREE.Scene
}

export interface GltfPoolSpec {
  material: THREE.Material
  castShadow?: boolean
  receiveShadow?: boolean
}

export function createMeshPool(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  cap: number,
  opts: MeshPoolOptions = {},
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, cap)
  mesh.count = 0
  mesh.castShadow = opts.castShadow ?? false
  mesh.receiveShadow = opts.receiveShadow ?? false
  mesh.frustumCulled = opts.frustumCulled ?? false
  opts.scene?.add(mesh)
  return mesh
}

export function extractGltfPools(
  gltfScene: THREE.Object3D,
  materialMap: Readonly<Record<string, GltfPoolSpec>>,
  cap: number,
  scene?: THREE.Scene,
): Map<string, THREE.InstancedMesh> {
  gltfScene.updateMatrixWorld(true)
  const geometries = new Map<string, THREE.BufferGeometry>()
  gltfScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry.clone()
      geo.applyMatrix4(obj.matrixWorld)
      geometries.set(obj.name, geo)
    }
  })

  const pools = new Map<string, THREE.InstancedMesh>()
  for (const [name, spec] of Object.entries(materialMap)) {
    const geo = geometries.get(name)
    if (!geo) throw new Error(`Missing expected mesh '${name}' in GLTF scene`)
    pools.set(
      name,
      createMeshPool(geo, spec.material, cap, {
        castShadow: spec.castShadow ?? false,
        receiveShadow: spec.receiveShadow ?? false,
        scene,
      }),
    )
    geometries.delete(name)
  }

  for (const unused of geometries.values()) {
    unused.dispose()
  }
  return pools
}

export function disposeGltfScene(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) m.dispose()
    }
  })
}

export function flushMeshPools(pools: readonly THREE.InstancedMesh[]): void {
  for (let i = 0; i < pools.length; i++) {
    const pool = pools[i]
    pool.visible = pool.count > 0
    if (pool.count > 0) {
      pool.instanceMatrix.needsUpdate = true
      if (pool.instanceColor) pool.instanceColor.needsUpdate = true
    }
  }
}

export function estimateTextureVramMB(
  textures: Iterable<THREE.Texture>,
  extraBytes = 0,
): number {
  let bytes = extraBytes
  for (const t of textures) {
    const img = t.image as { width?: number; height?: number } | undefined
    if (img?.width && img?.height) bytes += img.width * img.height * 5.33
  }
  return Number((bytes / (1024 * 1024)).toFixed(2))
}
