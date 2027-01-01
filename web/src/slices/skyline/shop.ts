import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE } from '../../engine/abi'
import {
  composeInstanceMatrix, createMeshPool, disposeGltfGeometriesOnly,
  disposeGltfTexturesAndScene, extractGltfPoolsPreserveMaps,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { SliceContext } from '../../engine/slice'

const CAP_SHOP = 4
const CAP_SHOP_DOOR = 8
const FLAG_SHOP_JUKEBOX_ON = 16
const FLAG_SHOP_MARQUEE_INTACT = 32
const FLAG_SHOP_MARQUEE_TRANSITION = 64
const FLAG_SHOP_REGISTER_CD = 128

// Distinct coastal stucco tints (seafoam-cream / sunlit cream / blush sand) applied only to shop_walls.
const SHOP_PASTEL_TINTS = [0xe6f4ec, 0xfffbf4, 0xfae8dc].map((h) => new THREE.Color(h))
const SIGN_BROKEN_TINT = new THREE.Color(0x283038)
const isFacadePart = (n: string) => /^shop_walls/.test(n)

export interface SplitEmissiveLod1Pools {
  body: THREE.InstancedMesh[]
  lit: THREE.InstancedMesh[]
  dark: THREE.InstancedMesh[]
}

export interface CoastalShopSubSlice {
  allPools: THREE.InstancedMesh[]
  beginFrame: (curNight: number, simTimeS: number) => void
  handleShop: (buf: Float32Array, o: number) => void
  handleDoor: (buf: Float32Array, o: number) => void
  endFrame: () => void
  applyQuality: (tier: QualityTier) => void
}

async function buildPlazaApronPool(
  ctx: SliceContext,
  texLoader: THREE.TextureLoader,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
): Promise<THREE.InstancedMesh> {
  const [map, nor, arm] = await Promise.all([
    texLoader.loadAsync('./assets/textures/shop_plaza_diff.jpg'),
    texLoader.loadAsync('./assets/textures/shop_plaza_nor.jpg'),
    texLoader.loadAsync('./assets/textures/shop_plaza_arm.jpg'),
  ])
  map.colorSpace = THREE.SRGBColorSpace
  const aniso = Math.min(8, Math.max(1, ctx.maxAniso))
  for (const t of [map, nor, arm]) {
    t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping
    t.repeat.set(2.5, 5.2); t.anisotropy = aniso
    trackedTextures.push(t)
  }
  const mat = new THREE.MeshStandardMaterial({
    map, normalMap: nor, normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: arm, aoMap: arm, aoMapIntensity: 0.35,
    roughness: 1.0, metalness: 0.0, envMapIntensity: 0.28,
  })
  ctx.setupMaterial(mat)
  ownedMaterials.push(mat)
  const geo = new THREE.PlaneGeometry(5.8, 12.0)
  geo.rotateX(-Math.PI / 2)
  geo.setAttribute('uv2', geo.attributes.uv)
  const pool = createMeshPool(geo, mat, 2, { scene: ctx.scene, castShadow: false, receiveShadow: true })
  pool.name = 'shop_plaza_apron'
  pool.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-27.70, 0.014, 10.6))
  pool.setMatrixAt(1, new THREE.Matrix4().makeTranslation(-27.70, 0.014, -4.0))
  pool.count = 2; pool.visible = true
  pool.instanceMatrix.needsUpdate = true
  return pool
}

/** Shared LOD1 pool splitter for any slice asset with emissive lit/dark swap pools (shop marquee, billboards). */
export function buildSplitEmissiveLod1Pools(
  gltfScene: THREE.Object3D,
  scene: THREE.Scene,
  cap: number,
  sharedMats: Map<string, THREE.Material>,
  darkMats: Map<string, THREE.Material>,
): SplitEmissiveLod1Pools {
  gltfScene.updateMatrixWorld(true)
  const body: THREE.InstancedMesh[] = []
  const lit: THREE.InstancedMesh[] = []
  const dark: THREE.InstancedMesh[] = []
  gltfScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    const shared = sharedMats.get(rawMat.name)
    if (!shared) return
    const geo = obj.geometry.clone()
    geo.applyMatrix4(obj.matrixWorld)
    const baseName = obj.name.replace(/\.\d+$/, '')
    const pool = createMeshPool(geo, shared, cap, { scene, castShadow: false, receiveShadow: true })
    pool.name = `${baseName}_lod1`
    const darkMat = darkMats.get(rawMat.name)
    if (darkMat) {
      lit.push(pool)
      const darkPool = createMeshPool(geo, darkMat, cap, { scene, castShadow: false, receiveShadow: true })
      darkPool.name = `${baseName}_lod1_dark`
      dark.push(darkPool)
    } else {
      body.push(pool)
    }
  })
  disposeGltfTexturesAndScene(gltfScene)
  return { body, lit, dark }
}

export async function createCoastalShopSubSlice(
  ctx: SliceContext,
  texLoader: THREE.TextureLoader,
  gltfLoader: GLTFLoader,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
): Promise<CoastalShopSubSlice> {
  const { scene, camera } = ctx
  const [shopFull, shopLod1, doorFull, plazaPool] = await Promise.all([
    gltfLoader.loadAsync('./assets/coastal_shop.glb'),
    gltfLoader.loadAsync('./assets/coastal_shop_lod1.glb'),
    gltfLoader.loadAsync('./assets/coastal_shop_door.glb'),
    buildPlazaApronPool(ctx, texLoader, trackedTextures, ownedMaterials),
  ])

  const signLitMats: THREE.MeshStandardMaterial[] = []
  const glowMats: THREE.MeshStandardMaterial[] = []
  const jukeGlowMats: THREE.MeshStandardMaterial[] = []
  const glassMats: THREE.MeshStandardMaterial[] = []
  const sharedMats = new Map<string, THREE.Material>()
  const darkMats = new Map<string, THREE.Material>()

  const fullMap = extractGltfPoolsPreserveMaps(shopFull.scene, CAP_SHOP, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      // Keep vertexColors strictly false so packed COLOR_0 (AO/Curv/Height) never tints cream stucco pink or brass brown!
      mat.vertexColors = false
      if (name.startsWith('shop_sign')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        mat.roughness = 0.85; mat.envMapIntensity = 0.08
        signLitMats.push(mat)
      } else if (name.startsWith('shop_jukebox_glow')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        jukeGlowMats.push(mat)
      } else if (name.startsWith('shop_interior_glow')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        glowMats.push(mat)
      } else if (name.startsWith('shop_glass')) {
        mat.transparent = true; mat.depthWrite = false; mat.side = THREE.DoubleSide
        mat.opacity = 0.28; mat.roughness = 0.03; mat.metalness = 0.22; mat.envMapIntensity = 2.1
        mat.emissive.setHex(0xffb45c); mat.emissiveIntensity = 0.0
        glassMats.push(mat)
      } else if (name.startsWith('shop_trim')) {
        mat.envMapIntensity = 0.95
      } else if (name.startsWith('shop_walls')) {
        mat.envMapIntensity = 0.30
      }
    },
  })
  disposeGltfGeometriesOnly(shopFull.scene)

  const body: THREE.InstancedMesh[] = []
  const lit: THREE.InstancedMesh[] = []
  const dark: THREE.InstancedMesh[] = []
  for (const [key, pool] of fullMap.entries()) {
    const srcMat = Array.isArray(pool.material) ? pool.material[0] : pool.material
    if (srcMat.name) sharedMats.set(srcMat.name, srcMat)
    if (key.startsWith('shop_sign')) {
      lit.push(pool)
      const darkMat = srcMat.clone()
      if (darkMat instanceof THREE.MeshStandardMaterial || darkMat instanceof THREE.MeshPhysicalMaterial) {
        darkMat.emissiveIntensity = 0.0; darkMat.toneMapped = true
        darkMat.roughness = 0.68; darkMat.envMapIntensity = 0.14
      }
      ownedMaterials.push(darkMat)
      if (srcMat.name) darkMats.set(srcMat.name, darkMat)
      const darkPool = createMeshPool(pool.geometry, darkMat, CAP_SHOP, { scene, castShadow: false, receiveShadow: true })
      darkPool.name = `${key}_dark`
      dark.push(darkPool)
    } else {
      body.push(pool)
    }
  }
  const full: SplitEmissiveLod1Pools = { body, lit, dark }
  const lod1 = buildSplitEmissiveLod1Pools(shopLod1.scene, scene, CAP_SHOP, sharedMats, darkMats)

  const doorPools = Array.from(extractGltfPoolsPreserveMaps(doorFull.scene, CAP_SHOP_DOOR, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      mat.vertexColors = false
      if (name.startsWith('shop_door_frame')) {
        mat.envMapIntensity = 1.15
      } else if (name.startsWith('shop_door_glass')) {
        mat.transparent = true; mat.depthWrite = false; mat.side = THREE.DoubleSide
        mat.opacity = 0.30; mat.roughness = 0.03; mat.metalness = 0.22; mat.envMapIntensity = 2.1
        mat.emissive.setHex(0xffb45c); mat.emissiveIntensity = 0.0
        glassMats.push(mat)
      }
    },
  }).values())
  disposeGltfGeometriesOnly(doorFull.scene)

  const allPools: THREE.InstancedMesh[] = [
    ...full.body, ...full.lit, ...full.dark,
    ...lod1.body, ...lod1.lit, ...lod1.dark,
    ...doorPools, plazaPool,
  ]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color(), tmpTint = new THREE.Color()
  const tmpNeutral = new THREE.Color(1, 1, 1)
  for (const p of allPools) p.setColorAt(0, tmpNeutral)

  let shopLodDistSq = 28 * 28, doorCullDistSq = 28 * 28
  let curNight = 0, curSimT = 0, lastSimT = 0, curTier: QualityTier = 'medium', jukeLevel = 0
  let sHi = 0, sLo = 0, lHi = 0, lLo = 0, dHi = 0, dLo = 0, doorCnt = 0
  let anyJukeboxOn = false, anyMarqueeTrans = false, anyRegisterCd = false
  const tmpSignMat = new THREE.Matrix4(), tmpJitter = new THREE.Matrix4()

  const isFar = (x: number, z: number, dSq: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z
    return dx * dx + dz * dz > dSq
  }

  return {
    allPools,
    beginFrame(night: number, simTimeS: number) {
      curNight = night; curSimT = simTimeS
      sHi = 0; sLo = 0; lHi = 0; lLo = 0; dHi = 0; dLo = 0; doorCnt = 0
      anyJukeboxOn = false; anyMarqueeTrans = false; anyRegisterCd = false
    },
    handleShop(buf, o) {
      const sz = buf[o + 3]
      const isVista = Math.abs(sz - 10.5) > 2.0
      const far = (curTier === 'medium' && isVista) || isFar(buf[o + 1], sz, shopLodDistSq)
      const bIdx = far ? sLo : sHi
      if (bIdx >= CAP_SHOP) return
      composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
      tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
      tmpTint.copy(tmpColor).multiply(SHOP_PASTEL_TINTS[(sHi + sLo) % SHOP_PASTEL_TINTS.length])
      const fl = Math.round(buf[o + 13])
      const marqueeIntact = (fl & FLAG_SHOP_MARQUEE_INTACT) !== 0
      const marqueeTrans = (fl & FLAG_SHOP_MARQUEE_TRANSITION) !== 0
      const isNightLit = (fl & FLAG_EMISSIVE) !== 0 && curNight > 0.01
      if ((fl & FLAG_SHOP_JUKEBOX_ON) !== 0) anyJukeboxOn = true
      if (marqueeTrans) anyMarqueeTrans = true
      if ((fl & FLAG_SHOP_REGISTER_CD) !== 0) anyRegisterCd = true
      const flickerLit = marqueeTrans && Math.sin(curSimT * 38.0) > 0.05
      // Subtle physical recoil/rattle during marquee fall/repair transition.
      if (marqueeTrans) {
        tmpJitter.makeTranslation(0.025 * Math.sin(curSimT * 52.0), -0.028 * Math.abs(Math.sin(curSimT * 43.0)), 0)
        tmpSignMat.copy(tmpMat).multiply(tmpJitter)
      } else {
        tmpSignMat.copy(tmpMat)
      }
      const tier = far ? lod1 : full
      for (let i = 0; i < tier.body.length; i++) {
        tier.body[i].setMatrixAt(bIdx, tmpMat)
        tier.body[i].setColorAt(bIdx, isFacadePart(tier.body[i].name) ? tmpTint : tmpNeutral)
      }
      if ((marqueeIntact || flickerLit) && isNightLit) {
        const li = far ? lLo++ : lHi++
        for (let i = 0; i < tier.lit.length; i++) {
          tier.lit[i].setMatrixAt(li, tmpSignMat)
          tier.lit[i].setColorAt(li, tmpNeutral)
        }
      } else {
        const di = far ? dLo++ : dHi++
        const sc = !marqueeIntact ? SIGN_BROKEN_TINT : tmpNeutral
        for (let i = 0; i < tier.dark.length; i++) {
          tier.dark[i].setMatrixAt(di, tmpSignMat)
          tier.dark[i].setColorAt(di, sc)
        }
      }
      if (far) sLo++; else sHi++
    },
    handleDoor(buf, o) {
      const dz = buf[o + 3]
      const isVistaDoor = Math.abs(dz - 10.5) > 2.5
      if (doorCnt >= CAP_SHOP_DOOR || (curTier === 'medium' && isVistaDoor) || isFar(buf[o + 1], dz, doorCullDistSq)) return
      composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
      for (let i = 0; i < doorPools.length; i++) {
        doorPools[i].setMatrixAt(doorCnt, tmpMat)
        doorPools[i].setColorAt(doorCnt, tmpNeutral)
      }
      doorCnt++
    },
    endFrame() {
      for (const p of full.body) p.count = sHi
      for (const p of lod1.body) p.count = sLo
      for (const p of full.lit) p.count = lHi
      for (const p of lod1.lit) p.count = lLo
      for (const p of full.dark) p.count = dHi
      for (const p of lod1.dark) p.count = dLo
      for (const p of doorPools) p.count = doorCnt
      for (const p of allPools) p.visible = p.count > 0

      // Cast wall shadows during day/golden-hour on high, or on medium only while right at/inside the shop (< 16m).
      const nearHero = !isFar(-33.75, 10.5, 16 * 16)
      const castWalls = curNight < 0.85 && (curTier === 'high' ? !isFar(-33.75, 10.5, 48 * 48) : nearHero)
      for (const p of full.body) p.castShadow = castWalls && isFacadePart(p.name)

      const dt = Math.max(0.016, Math.min(0.25, Math.abs(curSimT - lastSimT)))
      lastSimT = curSimT
      const jukeTarget = anyJukeboxOn ? 1.0 : 0.0
      jukeLevel += (jukeTarget - jukeLevel) * Math.min(1.0, dt * 8.0)

      const sputter = anyMarqueeTrans ? 0.45 + 0.55 * Math.abs(Math.sin(curSimT * 31.0)) : 1.0
      const signI = lHi + lLo > 0 ? 2.45 * curNight * sputter : 0.0
      for (const m of signLitMats) m.emissiveIntensity = signI
      // Strict WorldClock Day/Golden=0.0 on exterior windows, sconces & pendants — jukebox glow is strictly isolated!
      const glowI = curNight > 0.02 ? 2.45 * curNight : 0.0
      for (const m of glowMats) m.emissiveIntensity = glowI
      const jukeI = jukeLevel * (1.85 + 0.25 * Math.sin(curSimT * 4.2) + 0.12 * Math.sin(curSimT * 7.3)) + (curNight > 0.02 ? 0.35 * curNight : 0.0)
      for (const m of jukeGlowMats) m.emissiveIntensity = jukeI
      // In-world robbery cooldown alert beacon (warm amber <-> subtle crimson pulse with 0 extra draws).
      const glassEm = anyRegisterCd
        ? (curNight > 0.02 ? 0.24 * curNight : 0.14) + 0.12 * (0.5 + 0.5 * Math.sin(curSimT * 8.0))
        : (curNight > 0.02 ? 0.22 * curNight : 0.0)
      const glassHex = anyRegisterCd && Math.sin(curSimT * 8.0) > 0.0 ? 0xff5c38 : 0xffb45c
      const glassOp = curNight > 0.02 ? 0.30 : 0.28
      for (const m of glassMats) {
        m.emissive.setHex(glassHex)
        m.emissiveIntensity = glassEm
        m.opacity = glassOp
      }
    },
    applyQuality(tier: QualityTier) {
      curTier = tier
      shopLodDistSq = tier === 'medium' ? 28 * 28 : 185 * 185
      doorCullDistSq = tier === 'medium' ? 28 * 28 : 72 * 72
      const castWalls = curNight < 0.85 && (tier === 'high' ? !isFar(-33.75, 10.5, 48 * 48) : !isFar(-33.75, 10.5, 16 * 16))
      for (const p of full.body) p.castShadow = castWalls && isFacadePart(p.name)
      for (const p of lod1.body) p.castShadow = false
      for (const p of doorPools) p.castShadow = false
    },
  }
}
