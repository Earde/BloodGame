import * as THREE from 'three'
import type { SliceContext } from './slice'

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

export function collectMaterialTextures(
  mat: THREE.Material,
  maxAniso: number,
  out: THREE.Texture[],
): void {
  const m = mat as THREE.MeshStandardMaterial
  const texList: Array<THREE.Texture | null | undefined> = [
    m.map,
    m.normalMap,
    m.roughnessMap,
    m.metalnessMap,
    m.aoMap,
    m.emissiveMap,
    m.alphaMap,
  ]
  const aniso = Math.min(8, Math.max(1, maxAniso))
  for (const t of texList) {
    if (!t) continue
    t.anisotropy = aniso
    t.needsUpdate = true
    if (!out.includes(t)) out.push(t)
  }
}

export function composeInstanceMatrix(
  buf: Float32Array,
  offset: number,
  pos: THREE.Vector3,
  euler: THREE.Euler,
  quat: THREE.Quaternion,
  scale: THREE.Vector3,
  mat: THREE.Matrix4,
): THREE.Matrix4 {
  pos.set(buf[offset + 1], buf[offset + 2], buf[offset + 3])
  euler.set(buf[offset + 5], buf[offset + 4], buf[offset + 6], 'YXZ')
  quat.setFromEuler(euler)
  scale.set(buf[offset + 7], buf[offset + 8], buf[offset + 9])
  return mat.compose(pos, quat, scale)
}

export interface SingleMeshPoolResult {
  pool: THREE.InstancedMesh
  material: THREE.Material
}

export function extractSingleMeshPool(
  gltfScene: THREE.Object3D,
  expectedName: string,
  cap: number,
  castShadow: boolean,
  ctx: SliceContext,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
): SingleMeshPoolResult {
  gltfScene.updateMatrixWorld(true)
  let sourceMesh: THREE.Mesh | null = null
  const extraGeos: THREE.BufferGeometry[] = []
  const extraMats: THREE.Material[] = []

  gltfScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (!sourceMesh && (obj.name === expectedName || obj.name.startsWith(expectedName))) {
      sourceMesh = obj
      return
    }
    extraGeos.push(obj.geometry)
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const m of mats) extraMats.push(m)
  })

  if (!sourceMesh) {
    gltfScene.traverse((obj) => {
      if (!sourceMesh && obj instanceof THREE.Mesh) sourceMesh = obj
    })
  }
  if (!sourceMesh) {
    throw new Error(`Missing mesh '${expectedName}' in GLTF scene`)
  }

  const mesh = sourceMesh as THREE.Mesh
  const geo = mesh.geometry.clone()
  geo.applyMatrix4(mesh.matrixWorld)
  mesh.geometry.dispose()

  const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  const hasVertexColors = Boolean(geo.getAttribute('color'))
  if (rawMat instanceof THREE.MeshStandardMaterial) {
    rawMat.vertexColors = hasVertexColors
    rawMat.envMapIntensity = Math.min(rawMat.envMapIntensity ?? 1.0, 0.85)
    collectMaterialTextures(rawMat, ctx.maxAniso, trackedTextures)
  }
  ctx.setupMaterial(rawMat)
  ownedMaterials.push(rawMat)

  for (const g of extraGeos) g.dispose()
  for (const m of extraMats) {
    if (m !== rawMat) m.dispose()
  }

  const pool = createMeshPool(geo, rawMat, cap, {
    castShadow,
    receiveShadow: true,
    scene: ctx.scene,
  })
  return { pool, material: rawMat }
}

export interface ExtractGltfPoolsPreserveOptions {
  scene?: THREE.Scene
  ctx?: SliceContext
  trackedTextures?: THREE.Texture[]
  ownedMaterials?: THREE.Material[]
  maxAniso?: number
  vertexColors?: boolean
  frustumCulled?: boolean
  nameFilter?: (name: string, mesh: THREE.Mesh) => boolean
  onMaterial?: (mat: THREE.Material, name: string, geo: THREE.BufferGeometry) => void
}

export function extractGltfPoolsPreserveMaps(
  gltfRoot: THREE.Object3D,
  maxInstances: number,
  castShadow: boolean,
  receiveShadow: boolean,
  opts: ExtractGltfPoolsPreserveOptions = {},
): Map<string, THREE.InstancedMesh> {
  gltfRoot.updateMatrixWorld(true)
  const pools = new Map<string, THREE.InstancedMesh>()
  const seenMaterials = new Set<THREE.Material>()
  const aniso = opts.maxAniso ?? opts.ctx?.maxAniso ?? 8
  const targetScene = opts.scene ?? opts.ctx?.scene
  let duplicateIdx = 0

  gltfRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const baseName = obj.name || `mesh_${duplicateIdx}`
    if (opts.nameFilter && !opts.nameFilter(baseName, obj)) return

    const geo = obj.geometry.clone()
    geo.applyMatrix4(obj.matrixWorld)
    const hasBakeVcol = Boolean(geo.getAttribute('color'))

    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    if (!seenMaterials.has(rawMat)) {
      seenMaterials.add(rawMat)
      if (rawMat instanceof THREE.MeshStandardMaterial) {
        rawMat.userData.hasBakeVcol = hasBakeVcol
        if (opts.vertexColors !== undefined) {
          rawMat.vertexColors = opts.vertexColors
        }
        if (opts.trackedTextures) {
          collectMaterialTextures(rawMat, aniso, opts.trackedTextures)
        }
      }
      opts.ctx?.setupMaterial(rawMat)
      opts.onMaterial?.(rawMat, baseName, geo)
      opts.ownedMaterials?.push(rawMat)
    }

    const key = pools.has(baseName) ? `${baseName}#${duplicateIdx++}` : baseName
    const pool = createMeshPool(geo, rawMat, maxInstances, {
      castShadow,
      receiveShadow,
      frustumCulled: opts.frustumCulled ?? false,
      scene: targetScene,
    })
    pool.name = key
    pools.set(key, pool)
  })

  return pools
}

export function disposeGltfGeometriesOnly(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) obj.geometry.dispose()
  })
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

export function disposeGltfTexturesAndScene(root: THREE.Object3D): void {
  const texSet = new Set<THREE.Texture>()
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const raw of mats) {
      const m = raw as THREE.MeshStandardMaterial
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap, m.alphaMap]) {
        if (t) texSet.add(t)
      }
    }
  })
  for (const t of texSet) t.dispose()
  disposeGltfScene(root)
}

export function extractLod1PoolsSharingMaterials(
  gltfScene: THREE.Object3D,
  cap: number,
  scene: THREE.Scene,
  fullPools: readonly THREE.InstancedMesh[],
  opts?: { nameSuffix?: string },
): THREE.InstancedMesh[] {
  const byMat = new Map<string, THREE.Material>()
  const byName = new Map<string, THREE.Material>()
  for (const p of fullPools) {
    const m = Array.isArray(p.material) ? p.material[0] : p.material
    if (m.name) byMat.set(m.name, m)
    byName.set(p.name.split('#')[0], m)
  }
  gltfScene.updateMatrixWorld(true)
  const out: THREE.InstancedMesh[] = []
  let idx = 0
  gltfScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    const baseName = obj.name.replace(/\.\d+$/, '')
    const shared = byMat.get(rawMat.name) ?? byName.get(baseName)
    if (!shared) return
    const geo = obj.geometry.clone()
    geo.applyMatrix4(obj.matrixWorld)
    const pool = createMeshPool(geo, shared, cap, { scene, castShadow: false, receiveShadow: true })
    pool.name = `${obj.name || baseName}${opts?.nameSuffix ?? `#lod1_${idx++}`}`
    out.push(pool)
  })
  disposeGltfTexturesAndScene(gltfScene)
  return out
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
