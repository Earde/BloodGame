import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_BRAKING, FLAG_EMISSIVE } from '../../engine/abi'
import {
  composeInstanceMatrix, createMeshPool, disposeGltfGeometriesOnly, disposeGltfTexturesAndScene,
  extractGltfPoolsPreserveMaps, extractLod1PoolsSharingMaterials, flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import {
  MESH_DECO_HOTEL, MESH_DECO_PLANTER, MESH_DECO_TOWER, MESH_HOTEL_ATM, MESH_NEON_BILLBOARD,
} from '../world-abi'

const CAP_HOTEL = 12
const CAP_TOWER = 8
const CAP_PLANTER = 24
const CAP_BILLBOARD = 4
const CAP_ATM = 2
// Subtle Vice Coast Art Deco pastel facade tints applied only to walls/trim (never neon/windows).
const PASTEL_TINTS = [0xfff4ec, 0xf5c4bc, 0xbce6dc, 0xfae4ae, 0xe2ccf0, 0xbedcf4].map((h) => new THREE.Color(h))
const BB_BROKEN_NIGHT_TINT = new THREE.Color(0x5c7280)
const isFacadePart = (n: string) => /^(hotel_walls|hotel_trim|tower_walls|tower_trim)/.test(n)

interface BillboardTierPools {
  frame: THREE.InstancedMesh[]
  emissiveLit: THREE.InstancedMesh[]
  emissiveDark: THREE.InstancedMesh[]
}

interface TieredPools {
  hotel: THREE.InstancedMesh[]
  tower: THREE.InstancedMesh[]
  planter: THREE.InstancedMesh[]
  billboard: BillboardTierPools
  atm: THREE.InstancedMesh[]
}

function isShadowCaster(name: string): boolean {
  return name.startsWith('hotel_walls')
}

function buildBillboardTierPools(
  gltfScene: THREE.Object3D,
  ctx: SliceContext,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
  litMats: THREE.MeshStandardMaterial[],
  floodMats: THREE.MeshStandardMaterial[],
  sharedMats: Map<string, THREE.Material>,
  darkMats: Map<string, THREE.Material>,
): BillboardTierPools {
  const map = extractGltfPoolsPreserveMaps(gltfScene, CAP_BILLBOARD, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      if (name.startsWith('billboard_sign')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        litMats.push(mat)
      } else if (name.startsWith('billboard_floodlights')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        floodMats.push(mat)
      }
    },
  })
  const frame: THREE.InstancedMesh[] = []
  const emissiveLit: THREE.InstancedMesh[] = []
  const emissiveDark: THREE.InstancedMesh[] = []
  for (const [key, pool] of map.entries()) {
    const srcMat = Array.isArray(pool.material) ? pool.material[0] : pool.material
    if (srcMat.name) sharedMats.set(srcMat.name, srcMat)
    if (key.startsWith('billboard_sign') || key.startsWith('billboard_floodlights')) {
      emissiveLit.push(pool)
      const darkMat = srcMat.clone()
      if (darkMat instanceof THREE.MeshStandardMaterial || darkMat instanceof THREE.MeshPhysicalMaterial) {
        darkMat.emissiveIntensity = 0.0; darkMat.toneMapped = true
      }
      ownedMaterials.push(darkMat)
      if (srcMat.name) darkMats.set(srcMat.name, darkMat)
      const darkPool = createMeshPool(pool.geometry, darkMat, CAP_BILLBOARD, { scene: ctx.scene, castShadow: false, receiveShadow: true })
      darkPool.name = `${key}_dark`
      emissiveDark.push(darkPool)
    } else {
      frame.push(pool)
    }
  }
  disposeGltfGeometriesOnly(gltfScene)
  return { frame, emissiveLit, emissiveDark }
}

function buildBillboardLod1Pools(
  gltfScene: THREE.Object3D,
  scene: THREE.Scene,
  sharedMats: Map<string, THREE.Material>,
  darkMats: Map<string, THREE.Material>,
): BillboardTierPools {
  gltfScene.updateMatrixWorld(true)
  const frame: THREE.InstancedMesh[] = []
  const emissiveLit: THREE.InstancedMesh[] = []
  const emissiveDark: THREE.InstancedMesh[] = []
  gltfScene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    const shared = sharedMats.get(rawMat.name)
    if (!shared) return
    const geo = obj.geometry.clone()
    geo.applyMatrix4(obj.matrixWorld)
    const baseName = obj.name.replace(/\.\d+$/, '')
    const pool = createMeshPool(geo, shared, CAP_BILLBOARD, { scene, castShadow: false, receiveShadow: true })
    pool.name = `${baseName}_lod1`
    const darkMat = darkMats.get(rawMat.name)
    if (darkMat) {
      emissiveLit.push(pool)
      const darkPool = createMeshPool(geo, darkMat, CAP_BILLBOARD, { scene, castShadow: false, receiveShadow: true })
      darkPool.name = `${baseName}_lod1_dark`
      emissiveDark.push(darkPool)
    } else {
      frame.push(pool)
    }
  })
  disposeGltfTexturesAndScene(gltfScene)
  return { frame, emissiveLit, emissiveDark }
}

export async function createSkylineSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const { scene, camera } = ctx
  const [
    hotelFull, hotelLod1,
    towerFull, towerLod1,
    planterFull, planterLod1,
    bbFull, bbLod1,
    atmFull, atmLod1,
  ] = await Promise.all([
    gltfLoader.loadAsync('./assets/deco_hotel.glb'),
    gltfLoader.loadAsync('./assets/deco_hotel_lod1.glb'),
    gltfLoader.loadAsync('./assets/deco_tower.glb'),
    gltfLoader.loadAsync('./assets/deco_tower_lod1.glb'),
    gltfLoader.loadAsync('./assets/deco_planter_wall.glb'),
    gltfLoader.loadAsync('./assets/deco_planter_wall_lod1.glb'),
    gltfLoader.loadAsync('./assets/neon_billboard.glb'),
    gltfLoader.loadAsync('./assets/neon_billboard_lod1.glb'),
    gltfLoader.loadAsync('./assets/hotel_atm.glb'),
    gltfLoader.loadAsync('./assets/hotel_atm_lod1.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const ownedMaterials: THREE.Material[] = []
  const hotelSignMats: THREE.MeshStandardMaterial[] = []
  const hotelWindowMats: THREE.MeshStandardMaterial[] = []
  const towerCrownMats: THREE.MeshStandardMaterial[] = []
  const towerWindowMats: THREE.MeshStandardMaterial[] = []
  const bbSignMats: THREE.MeshStandardMaterial[] = []
  const bbFloodMats: THREE.MeshStandardMaterial[] = []
  const atmScreenMats: Array<{ mat: THREE.MeshStandardMaterial; baseColor: THREE.Color }> = []

  const extractSimple = (gltfScene: THREE.Object3D, cap: number, kind: 'hotel' | 'tower' | 'planter' | 'atm') => {
    const pools = Array.from(extractGltfPoolsPreserveMaps(gltfScene, cap, false, true, {
      ctx, trackedTextures, ownedMaterials, vertexColors: false,
      onMaterial(mat, name) {
        if (!(mat instanceof THREE.MeshStandardMaterial)) return
        if (kind === 'hotel') {
          if (name.startsWith('hotel_sign')) {
            mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
            hotelSignMats.push(mat)
          } else if (name.startsWith('hotel_windows')) {
            mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
            hotelWindowMats.push(mat)
          }
        } else if (kind === 'tower') {
          if (name.startsWith('tower_crown_glow')) {
            mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
            towerCrownMats.push(mat)
          } else if (name.startsWith('tower_windows')) {
            mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
            towerWindowMats.push(mat)
          }
        } else if (kind === 'planter') {
          if (name.startsWith('planter_foliage')) {
            mat.side = THREE.DoubleSide
            mat.alphaTest = 0.42
          }
        } else if (kind === 'atm' && name.startsWith('atm_screen')) {
          mat.toneMapped = false; mat.emissive.setHex(0x18f8ec); mat.emissiveIntensity = 1.85
          mat.envMapIntensity = 0.04; mat.roughness = 0.85
          atmScreenMats.push({ mat, baseColor: mat.color.clone() })
        }
      },
    }).values())
    disposeGltfGeometriesOnly(gltfScene)
    return pools
  }

  const bbSharedMats = new Map<string, THREE.Material>()
  const bbDarkMats = new Map<string, THREE.Material>()
  const hotelFullPools = extractSimple(hotelFull.scene, CAP_HOTEL, 'hotel')
  const towerFullPools = extractSimple(towerFull.scene, CAP_TOWER, 'tower')
  const planterFullPools = extractSimple(planterFull.scene, CAP_PLANTER, 'planter')
  const atmFullPools = extractSimple(atmFull.scene, CAP_ATM, 'atm')

  const full: TieredPools = {
    hotel: hotelFullPools, tower: towerFullPools, planter: planterFullPools, atm: atmFullPools,
    billboard: buildBillboardTierPools(bbFull.scene, ctx, trackedTextures, ownedMaterials, bbSignMats, bbFloodMats, bbSharedMats, bbDarkMats),
  }
  const lod1: TieredPools = {
    hotel: extractLod1PoolsSharingMaterials(hotelLod1.scene, CAP_HOTEL, scene, hotelFullPools),
    tower: extractLod1PoolsSharingMaterials(towerLod1.scene, CAP_TOWER, scene, towerFullPools),
    planter: extractLod1PoolsSharingMaterials(planterLod1.scene, CAP_PLANTER, scene, planterFullPools),
    billboard: buildBillboardLod1Pools(bbLod1.scene, scene, bbSharedMats, bbDarkMats),
    atm: extractLod1PoolsSharingMaterials(atmLod1.scene, CAP_ATM, scene, atmFullPools),
  }

  const collectAll = (t: TieredPools): THREE.InstancedMesh[] => [
    ...t.hotel, ...t.tower, ...t.planter,
    ...t.billboard.frame, ...t.billboard.emissiveLit, ...t.billboard.emissiveDark,
    ...t.atm,
  ]
  const fullPools = collectAll(full)
  const lod1Pools = collectAll(lod1)
  const allPools = [...fullPools, ...lod1Pools]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color(), tmpTint = new THREE.Color()
  const tmpNeutral = new THREE.Color(1, 1, 1)

  let lodDistSq = 110 * 110, hotelLodDistSq = 75 * 75, bgLodDistSq = 80 * 80, useBgLod1 = true
  let curNight = 0
  let hotelHi = 0, hotelLo = 0, towerHi = 0, towerLo = 0, planterHi = 0, planterLo = 0
  let bbHi = 0, bbLo = 0, bbLitHi = 0, bbLitLo = 0, bbDarkHi = 0, bbDarkLo = 0, atmHi = 0, atmLo = 0
  let hotelLit = false, towerLit = false, atmLit = false, atmCooldown = false

  for (const p of [...full.hotel, ...lod1.hotel, ...full.tower, ...lod1.tower, ...full.planter, ...lod1.planter, ...full.billboard.frame, ...lod1.billboard.frame, ...full.billboard.emissiveLit, ...lod1.billboard.emissiveLit, ...full.billboard.emissiveDark, ...lod1.billboard.emissiveDark]) p.setColorAt(0, tmpNeutral)
  const isFar = (x: number, z: number, dSq: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z
    return dx * dx + dz * dz > dSq
  }

  const handleHotel: InstanceHandler = (buf, o) => {
    const far = isFar(buf[o + 1], buf[o + 3], hotelLodDistSq), idx = far ? hotelLo : hotelHi
    if (idx >= CAP_HOTEL) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    tmpTint.copy(tmpColor).multiply(PASTEL_TINTS[(hotelHi + hotelLo) % PASTEL_TINTS.length])
    if ((Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0) hotelLit = true
    const pools = far ? lod1.hotel : full.hotel
    for (let i = 0; i < pools.length; i++) {
      pools[i].setMatrixAt(idx, tmpMat)
      pools[i].setColorAt(idx, isFacadePart(pools[i].name) ? tmpTint : tmpNeutral)
    }
    if (far) hotelLo++; else hotelHi++
  }

  const handleTower: InstanceHandler = (buf, o) => {
    const far = useBgLod1 || isFar(buf[o + 1], buf[o + 3], bgLodDistSq), idx = far ? towerLo : towerHi
    if (idx >= CAP_TOWER) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    tmpTint.copy(tmpColor).multiply(PASTEL_TINTS[((towerHi + towerLo) * 2 + 1) % PASTEL_TINTS.length])
    if ((Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0) towerLit = true
    const pools = far ? lod1.tower : full.tower
    for (let i = 0; i < pools.length; i++) {
      pools[i].setMatrixAt(idx, tmpMat)
      pools[i].setColorAt(idx, isFacadePart(pools[i].name) ? tmpTint : tmpNeutral)
    }
    if (far) towerLo++; else towerHi++
  }

  const handlePlanter: InstanceHandler = (buf, o) => {
    const far = useBgLod1 || isFar(buf[o + 1], buf[o + 3], bgLodDistSq), idx = far ? planterLo : planterHi
    if (idx >= CAP_PLANTER) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    const pools = far ? lod1.planter : full.planter
    for (let i = 0; i < pools.length; i++) {
      pools[i].setMatrixAt(idx, tmpMat)
      pools[i].setColorAt(idx, tmpColor)
    }
    if (far) planterLo++; else planterHi++
  }

  const handleBillboard: InstanceHandler = (buf, o) => {
    const far = isFar(buf[o + 1], buf[o + 3], lodDistSq), idx = far ? bbLo : bbHi
    if (idx >= CAP_BILLBOARD) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    const isLit = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0 && curNight > 0.01
    const bb = far ? lod1.billboard : full.billboard
    for (let i = 0; i < bb.frame.length; i++) { bb.frame[i].setMatrixAt(idx, tmpMat); bb.frame[i].setColorAt(idx, tmpColor) }
    if (isLit) {
      const lIdx = far ? bbLitLo++ : bbLitHi++
      for (let i = 0; i < bb.emissiveLit.length; i++) { bb.emissiveLit[i].setMatrixAt(lIdx, tmpMat); bb.emissiveLit[i].setColorAt(lIdx, tmpColor) }
    } else {
      const darkCol = buf[o + 10] < 0.7 && curNight > 0.05 ? BB_BROKEN_NIGHT_TINT : tmpColor
      const dIdx = far ? bbDarkLo++ : bbDarkHi++
      for (let i = 0; i < bb.emissiveDark.length; i++) { bb.emissiveDark[i].setMatrixAt(dIdx, tmpMat); bb.emissiveDark[i].setColorAt(dIdx, darkCol) }
    }
    if (far) bbLo++; else bbHi++
  }

  const handleAtm: InstanceHandler = (buf, o) => {
    const far = isFar(buf[o + 1], buf[o + 3], lodDistSq), idx = far ? atmLo : atmHi
    if (idx >= CAP_ATM) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const fl = Math.round(buf[o + 13])
    if ((fl & FLAG_EMISSIVE) !== 0) atmLit = true
    if ((fl & FLAG_BRAKING) !== 0) atmCooldown = true
    const pools = far ? lod1.atm : full.atm
    for (let i = 0; i < pools.length; i++) pools[i].setMatrixAt(idx, tmpMat)
    if (far) atmLo++; else atmHi++
  }

  return {
    id: 'vice-skyline',
    handlers: [
      [MESH_DECO_HOTEL, handleHotel],
      [MESH_DECO_TOWER, handleTower],
      [MESH_DECO_PLANTER, handlePlanter],
      [MESH_NEON_BILLBOARD, handleBillboard],
      [MESH_HOTEL_ATM, handleAtm],
    ],
    trackedTextures,
    beginFrame(atmosphere: AtmosphereState) {
      curNight = Math.max(0, Math.min(1, atmosphere.headlightIntensity))
      hotelHi = 0; hotelLo = 0; towerHi = 0; towerLo = 0; planterHi = 0; planterLo = 0
      bbHi = 0; bbLo = 0; bbLitHi = 0; bbLitLo = 0; bbDarkHi = 0; bbDarkLo = 0; atmHi = 0; atmLo = 0
      hotelLit = false; towerLit = false; atmLit = false; atmCooldown = false
    },
    endFrame() {
      for (let i = 0; i < full.hotel.length; i++) full.hotel[i].count = hotelHi
      for (let i = 0; i < lod1.hotel.length; i++) lod1.hotel[i].count = hotelLo
      for (let i = 0; i < full.tower.length; i++) full.tower[i].count = towerHi
      for (let i = 0; i < lod1.tower.length; i++) lod1.tower[i].count = towerLo
      for (let i = 0; i < full.planter.length; i++) full.planter[i].count = planterHi
      for (let i = 0; i < lod1.planter.length; i++) lod1.planter[i].count = planterLo
      for (let i = 0; i < full.billboard.frame.length; i++) full.billboard.frame[i].count = bbHi
      for (let i = 0; i < lod1.billboard.frame.length; i++) lod1.billboard.frame[i].count = bbLo
      for (let i = 0; i < full.billboard.emissiveLit.length; i++) full.billboard.emissiveLit[i].count = bbLitHi
      for (let i = 0; i < lod1.billboard.emissiveLit.length; i++) lod1.billboard.emissiveLit[i].count = bbLitLo
      for (let i = 0; i < full.billboard.emissiveDark.length; i++) full.billboard.emissiveDark[i].count = bbDarkHi
      for (let i = 0; i < lod1.billboard.emissiveDark.length; i++) lod1.billboard.emissiveDark[i].count = bbDarkLo
      for (let i = 0; i < full.atm.length; i++) full.atm[i].count = atmHi
      for (let i = 0; i < lod1.atm.length; i++) lod1.atm[i].count = atmLo
      flushMeshPools(allPools)

      // Strict WorldClock Day=OFF (0.0) emissive contract; ramp brightly into AgX bloom at Dusk/Night.
      const hotelSignI = hotelLit ? 3.6 * curNight : 0.0
      const hotelWinI = hotelLit ? 2.4 * curNight : 0.0
      const towerCrownI = towerLit ? 3.5 * curNight : 0.0
      const towerWinI = towerLit ? 2.1 * curNight : 0.0
      const anyBbLit = bbLitHi + bbLitLo > 0
      const bbSignI = anyBbLit ? 3.8 * curNight : 0.0
      const bbFloodI = anyBbLit ? 4.2 * curNight : 0.0
      for (const m of hotelSignMats) m.emissiveIntensity = hotelSignI
      for (const m of hotelWindowMats) m.emissiveIntensity = hotelWinI
      for (const m of towerCrownMats) m.emissiveIntensity = towerCrownI
      for (const m of towerWindowMats) m.emissiveIntensity = towerWinI
      for (const m of bbSignMats) m.emissiveIntensity = bbSignI
      for (const m of bbFloodMats) m.emissiveIntensity = bbFloodI

      for (const entry of atmScreenMats) {
        if (atmCooldown) {
          entry.mat.color.setHex(0xffb44c)
          entry.mat.emissive.setHex(0xff8a14)
          entry.mat.emissiveIntensity = curNight > 0.01 ? 3.2 : 2.35
        } else {
          entry.mat.color.copy(entry.baseColor)
          entry.mat.emissive.setHex(0x18f8ec)
          entry.mat.emissiveIntensity = atmLit && curNight > 0.01 ? 2.8 : 1.85
        }
      }
    },
    applyQuality(tier: QualityTier) {
      useBgLod1 = true
      lodDistSq = tier === 'medium' ? 185 * 185 : 220 * 220
      hotelLodDistSq = tier === 'medium' ? 75 * 75 : 110 * 110
      bgLodDistSq = tier === 'medium' ? 60 * 60 : 85 * 85
      const castHi = tier === 'high'
      for (let i = 0; i < fullPools.length; i++) {
        fullPools[i].castShadow = castHi && isShadowCaster(fullPools[i].name)
      }
      for (let i = 0; i < lod1Pools.length; i++) {
        lod1Pools[i].castShadow = false
      }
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
    },
  }
}
