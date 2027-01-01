import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_EMISSIVE } from '../../engine/abi'
import {
  composeInstanceMatrix, createMeshPool, disposeGltfGeometriesOnly,
  extractGltfPoolsPreserveMaps, extractLod1PoolsSharingMaterials,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { SliceContext } from '../../engine/slice'

const CAP_APT = 4
const CAP_APT_DOOR = 8
const CAP_APT_SCONCE = CAP_APT * 2
const FLAG_APT_INTERCOM_ACTIVE = 16
const FLAG_APT_SCONCE_INTACT = 32
const FLAG_APT_SCONCE_TRANSITION = 64
const FLAG_APT_MAILBOX_CD = 128
const FLAG_APT_SCONCE_R_INTACT = 256
const FLAG_APT_SCONCE_R_TRANSITION = 512

const APT_HERO_Z = -4.0
// Distinct coastal Art Deco tints (Mint / Sunlit Ivory / Warm Coral Peach) applied only to apt_walls.
const APT_PASTEL_TINTS = [0xd4f0e4, 0xfff6e4, 0xf8d4c4].map((h) => new THREE.Color(h))
const isFacadePart = (n: string) => /^apt_walls/.test(n)

function dutyPulse(t: number, period: number, duty: number): number {
  const ph = ((t % period) + period) % period / period
  const rise = Math.min(1, ph / 0.14)
  const fall = ph < duty ? 1 : Math.max(0, 1 - (ph - duty) / 0.18)
  const e = Math.min(rise, fall)
  return e * e * (3 - 2 * e)
}

function hashedSputter(t: number): number {
  const slot = Math.floor(t * 14.0)
  const h = Math.sin(slot * 127.1 + 311.7) * 43758.5453
  const r = h - Math.floor(h)
  const frac = t * 14.0 - slot
  const ramp = frac * frac * (3 - 2 * frac)
  return r > 0.34 ? 0.55 + 0.45 * ramp : 0.08 + 0.12 * r
}

export interface ApartmentsSubSlice {
  allPools: THREE.InstancedMesh[]
  beginFrame: (curNight: number, simTimeS: number) => void
  handleApt: (buf: Float32Array, o: number) => void
  handleDoor: (buf: Float32Array, o: number) => void
  endFrame: () => void
  applyQuality: (tier: QualityTier) => void
}

export async function createApartmentsSubSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
  trackedTextures: THREE.Texture[],
  ownedMaterials: THREE.Material[],
): Promise<ApartmentsSubSlice> {
  const { scene, camera } = ctx
  const [aptFull, aptLod1, doorFull] = await Promise.all([
    gltfLoader.loadAsync('./assets/coral_palms_apt.glb'),
    gltfLoader.loadAsync('./assets/coral_palms_apt_lod1.glb'),
    gltfLoader.loadAsync('./assets/coral_palms_apt_door.glb'),
  ])

  const signMats: THREE.MeshStandardMaterial[] = []
  const winGlowMats: THREE.MeshStandardMaterial[] = []
  const sconceLitMats: THREE.MeshStandardMaterial[] = []
  const sconceTransMats: THREE.MeshStandardMaterial[] = []
  const glassMats: THREE.MeshStandardMaterial[] = []

  const fullMap = extractGltfPoolsPreserveMaps(aptFull.scene, CAP_APT, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      mat.vertexColors = false
      const key = mat.name || name
      if (key.startsWith('apt_neon_sign')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        mat.roughness = 0.85; mat.envMapIntensity = 0.08
        signMats.push(mat)
      } else if (key.startsWith('apt_window_glow')) {
        mat.toneMapped = false; mat.emissive.setHex(0xffffff); mat.emissiveIntensity = 0.0
        winGlowMats.push(mat)
      } else if (key.startsWith('apt_glass')) {
        mat.transparent = true; mat.depthWrite = false; mat.side = THREE.DoubleSide
        mat.opacity = 0.24; mat.roughness = 0.04; mat.metalness = 0.22; mat.envMapIntensity = 2.0
        mat.emissiveIntensity = 0.0
        glassMats.push(mat)
      } else if (key.startsWith('apt_trim_brass')) {
        mat.envMapIntensity = 0.48
      } else if (key.startsWith('apt_walls')) {
        mat.envMapIntensity = 0.30
      }
    },
  })
  disposeGltfGeometriesOnly(aptFull.scene)

  const body: THREE.InstancedMesh[] = []
  const lit: THREE.InstancedMesh[] = []
  const dark: THREE.InstancedMesh[] = []
  const trans: THREE.InstancedMesh[] = []
  const sconceOff = new THREE.Vector3(4.07, 1.98, 1.32)
  for (const [key, pool] of fullMap.entries()) {
    const srcMat = Array.isArray(pool.material) ? pool.material[0] : pool.material
    if (key.startsWith('apt_sconce_r')) {
      // Runtime shares centered apt_sconce_l geometry at ±z offset (0 extra draw calls); turntable renders both.
      scene.remove(pool)
      pool.geometry.dispose()
      continue
    }
    if (key.startsWith('apt_sconce_l')) {
      pool.geometry.computeBoundingBox()
      if (pool.geometry.boundingBox) {
        pool.geometry.boundingBox.getCenter(sconceOff)
        pool.geometry.translate(-sconceOff.x, -sconceOff.y, -sconceOff.z)
      }
      scene.remove(pool)
      // Clone sconce materials (0 extra VRAM, shared GPU maps) so shooting 1 globe never dims apt_window_glow or opposite globe.
      const sLitMat = srcMat.clone()
      if (sLitMat instanceof THREE.MeshStandardMaterial) {
        sLitMat.toneMapped = false; sLitMat.emissive.setHex(0xffffff); sLitMat.emissiveIntensity = 0.0
        sconceLitMats.push(sLitMat)
      }
      ownedMaterials.push(sLitMat)
      const litPool = createMeshPool(pool.geometry, sLitMat, CAP_APT_SCONCE, { scene, castShadow: false, receiveShadow: true })
      litPool.name = 'apt_sconce_lit'
      lit.push(litPool)

      const sDarkMat = srcMat.clone()
      if (sDarkMat instanceof THREE.MeshStandardMaterial || sDarkMat instanceof THREE.MeshPhysicalMaterial) {
        sDarkMat.emissiveIntensity = 0.0; sDarkMat.toneMapped = true
        sDarkMat.roughness = 0.24; sDarkMat.envMapIntensity = 0.34
      }
      ownedMaterials.push(sDarkMat)
      const darkPool = createMeshPool(pool.geometry, sDarkMat, CAP_APT_SCONCE, { scene, castShadow: false, receiveShadow: true })
      darkPool.name = 'apt_sconce_dark'
      dark.push(darkPool)

      const sTransMat = srcMat.clone()
      if (sTransMat instanceof THREE.MeshStandardMaterial) {
        sTransMat.toneMapped = false; sTransMat.emissive.setHex(0xffc97a); sTransMat.emissiveIntensity = 0.0
        sconceTransMats.push(sTransMat)
      }
      ownedMaterials.push(sTransMat)
      const transPool = createMeshPool(pool.geometry, sTransMat, CAP_APT_SCONCE, { scene, castShadow: false, receiveShadow: true })
      transPool.name = 'apt_sconce_trans'
      trans.push(transPool)
    } else {
      body.push(pool)
    }
  }
  const full = { body, lit, dark, trans }
  const lod1Pools: THREE.InstancedMesh[] = extractLod1PoolsSharingMaterials(aptLod1.scene, CAP_APT, scene, full.body)

  const doorPools = Array.from(extractGltfPoolsPreserveMaps(doorFull.scene, CAP_APT_DOOR, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return
      mat.vertexColors = false
      const key = mat.name || name
      if (key.startsWith('apt_door_brass')) {
        mat.envMapIntensity = 1.15
      } else if (key.startsWith('apt_door_glass')) {
        mat.transparent = true; mat.depthWrite = false; mat.side = THREE.DoubleSide
        mat.opacity = 0.24; mat.roughness = 0.04; mat.metalness = 0.22; mat.envMapIntensity = 2.0
        mat.emissiveIntensity = 0.0
        glassMats.push(mat)
      }
    },
  }).values())
  disposeGltfGeometriesOnly(doorFull.scene)

  // State-reactive indicator overlays (count=0 / visible=false when idle -> 0 idle draw calls, 0 extra VRAM!).
  const ledGeo = new THREE.BoxGeometry(0.025, 0.08, 0.08)
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x38ffaa, toneMapped: false })
  ownedMaterials.push(ledMat)
  const intercomLedPool = createMeshPool(ledGeo, ledMat, 1, { scene, castShadow: false, receiveShadow: false })
  intercomLedPool.name = 'apt_intercom_led'
  intercomLedPool.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-30.18, 1.48, -2.80))
  intercomLedPool.count = 0; intercomLedPool.visible = false

  const openBoxGeo = new THREE.BoxGeometry(0.32, 0.19, 0.06)
  const openBoxMat = new THREE.MeshStandardMaterial({ color: 0x1a1510, roughness: 0.85, metalness: 0.1 })
  ctx.setupMaterial(openBoxMat); ownedMaterials.push(openBoxMat)
  const mailboxOpenPool = createMeshPool(openBoxGeo, openBoxMat, 1, { scene, castShadow: false, receiveShadow: true })
  mailboxOpenPool.name = 'apt_mailbox_open'
  mailboxOpenPool.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-32.65, 1.38, -9.12))
  mailboxOpenPool.count = 0; mailboxOpenPool.visible = false

  const flapGeo = new THREE.BoxGeometry(0.31, 0.18, 0.02)
  const flapMat = new THREE.MeshStandardMaterial({ color: 0xcfa658, roughness: 0.44, metalness: 0.68, envMapIntensity: 0.48 })
  ctx.setupMaterial(flapMat); ownedMaterials.push(flapMat)
  const mailboxFlapPool = createMeshPool(flapGeo, flapMat, 1, { scene, castShadow: false, receiveShadow: true })
  mailboxFlapPool.name = 'apt_mailbox_flap'
  const flapMat4 = new THREE.Matrix4().compose(
    new THREE.Vector3(-32.79, 1.38, -9.03),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.92, 0)),
    new THREE.Vector3(1, 1, 1),
  )
  mailboxFlapPool.setMatrixAt(0, flapMat4)
  mailboxFlapPool.count = 0; mailboxFlapPool.visible = false

  const allPools: THREE.InstancedMesh[] = [
    ...full.body, ...full.lit, ...full.dark, ...full.trans,
    ...lod1Pools,
    ...doorPools, intercomLedPool, mailboxOpenPool, mailboxFlapPool,
  ]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpGlobeMat = new THREE.Matrix4(), tmpOffMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color(), tmpTint = new THREE.Color()
  const tmpNeutral = new THREE.Color(1, 1, 1)
  for (const p of allPools) p.setColorAt(0, tmpNeutral)

  let aptLodDistSq = 28 * 28, doorCullDistSq = 28 * 28
  let curNight = 0, curSimT = 0, curTier: QualityTier = 'medium'
  let aHi = 0, aLo = 0, lHi = 0, dHi = 0, tHi = 0, doorCnt = 0
  let anyIntercom = false, anyMailboxCd = false
  const promotedVistaZ: number[] = []

  const isFar = (x: number, z: number, dSq: number) => {
    const dx = x - camera.position.x, dz = z - camera.position.z
    return dx * dx + dz * dz > dSq
  }
  const emitGlobe = (intact: boolean, isTrans: boolean, isNightLit: boolean, offZ: number) => {
    tmpOffMat.makeTranslation(sconceOff.x, sconceOff.y, offZ)
    tmpGlobeMat.copy(tmpMat).multiply(tmpOffMat)
    if (isTrans && tHi < CAP_APT_SCONCE) {
      const ti = tHi++
      for (let i = 0; i < full.trans.length; i++) { full.trans[i].setMatrixAt(ti, tmpGlobeMat); full.trans[i].setColorAt(ti, tmpNeutral) }
    } else if (intact) {
      if (isNightLit && lHi < CAP_APT_SCONCE) {
        const li = lHi++
        for (let i = 0; i < full.lit.length; i++) { full.lit[i].setMatrixAt(li, tmpGlobeMat); full.lit[i].setColorAt(li, tmpNeutral) }
      } else if (!isNightLit && dHi < CAP_APT_SCONCE) {
        const di = dHi++
        for (let i = 0; i < full.dark.length; i++) { full.dark[i].setMatrixAt(di, tmpGlobeMat); full.dark[i].setColorAt(di, tmpNeutral) }
      }
    }
  }

  return {
    allPools,
    beginFrame(night: number, simTimeS: number) {
      curNight = night; curSimT = simTimeS
      aHi = 0; aLo = 0; lHi = 0; dHi = 0; tHi = 0; doorCnt = 0
      anyIntercom = false; anyMailboxCd = false
      promotedVistaZ.length = 0
    },
    handleApt(buf, o) {
      const az = buf[o + 3]
      const fl = Math.round(buf[o + 13])
      const sconceLIntact = (fl & FLAG_APT_SCONCE_INTACT) !== 0
      const sconceLTrans = (fl & FLAG_APT_SCONCE_TRANSITION) !== 0
      const sconceRIntact = (fl & FLAG_APT_SCONCE_R_INTACT) !== 0
      const sconceRTrans = (fl & FLAG_APT_SCONCE_R_TRANSITION) !== 0
      const isVista = Math.abs(az - APT_HERO_Z) > 2.5
      const allIntact = sconceLIntact && !sconceLTrans && sconceRIntact && !sconceRTrans
      // Keep intact vista slots on LOD1 on medium for draw-call headroom; promote immediately if shot/sputtering.
      const far = (curTier === 'medium' && isVista && allIntact) || isFar(buf[o + 1], az, aptLodDistSq)
      const bIdx = far ? aLo : aHi
      if (bIdx >= CAP_APT) return
      composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
      tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
      tmpTint.copy(tmpColor).multiply(APT_PASTEL_TINTS[(aHi + aLo) % APT_PASTEL_TINTS.length])
      const isNightLit = (fl & FLAG_EMISSIVE) !== 0 && curNight > 0.01
      if ((fl & FLAG_APT_INTERCOM_ACTIVE) !== 0) anyIntercom = true
      if ((fl & FLAG_APT_MAILBOX_CD) !== 0) anyMailboxCd = true

      const bodyPools = far ? lod1Pools : full.body
      for (let i = 0; i < bodyPools.length; i++) {
        bodyPools[i].setMatrixAt(bIdx, tmpMat)
        bodyPools[i].setColorAt(bIdx, isFacadePart(bodyPools[i].name) ? tmpTint : tmpNeutral)
      }
      if (!far) {
        if (isVista) promotedVistaZ.push(az)
        emitGlobe(sconceLIntact, sconceLTrans, isNightLit, sconceOff.z)
        emitGlobe(sconceRIntact, sconceRTrans, isNightLit, -sconceOff.z)
      }
      if (far) aLo++; else aHi++
    },
    handleDoor(buf, o) {
      const dz = buf[o + 3]
      const isVistaDoor = Math.abs(dz - APT_HERO_Z) > 2.5
      let vistaPromoted = false
      if (isVistaDoor && promotedVistaZ.length > 0) {
        for (let i = 0; i < promotedVistaZ.length; i++) {
          if (Math.abs(dz - promotedVistaZ[i]) < 2.5) { vistaPromoted = true; break }
        }
      }
      if (doorCnt >= CAP_APT_DOOR || (curTier === 'medium' && isVistaDoor && !vistaPromoted) || isFar(buf[o + 1], dz, doorCullDistSq)) return
      composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
      for (let i = 0; i < doorPools.length; i++) {
        doorPools[i].setMatrixAt(doorCnt, tmpMat)
        doorPools[i].setColorAt(doorCnt, tmpNeutral)
      }
      doorCnt++
    },
    endFrame() {
      for (const p of full.body) p.count = aHi
      for (const p of lod1Pools) p.count = aLo
      for (const p of full.lit) p.count = lHi
      for (const p of full.dark) p.count = dHi
      for (const p of full.trans) p.count = tHi
      for (const p of doorPools) p.count = doorCnt
      intercomLedPool.count = anyIntercom ? 1 : 0
      mailboxOpenPool.count = anyMailboxCd ? 1 : 0
      mailboxFlapPool.count = anyMailboxCd ? 1 : 0
      for (const p of allPools) p.visible = p.count > 0

      // Keep wall CSM shadows on high (< 48m to protect overview draw headroom), or medium right at lobby (< 16m).
      const nearHero = !isFar(-33.75, APT_HERO_Z, 16 * 16)
      const castWalls = curNight < 0.85 && (curTier === 'high' ? !isFar(-33.75, APT_HERO_Z, 48 * 48) : nearHero)
      for (const p of full.body) p.castShadow = castWalls && isFacadePart(p.name)

      // Strict WorldClock Day=OFF (0.0) emissives ramping into AgX bloom at dusk/night.
      const buzzPulse = anyIntercom ? dutyPulse(curSimT, 0.52, 0.56) : 0.0
      if (anyIntercom) ledMat.color.setRGB(0.28 + 0.72 * buzzPulse, 1.8 + 1.2 * buzzPulse, 0.9 + 0.5 * buzzPulse)
      const signI = curNight > 0.02 ? 3.8 * curNight : 0.0
      const winI = curNight > 0.02 ? 2.85 * curNight : 0.0
      const sconceI = lHi > 0 ? 3.2 * curNight : 0.0
      const sputterI = tHi > 0 ? (0.4 + 2.2 * curNight) * hashedSputter(curSimT) : 0.0
      for (const m of signMats) m.emissiveIntensity = signI
      for (const m of winGlowMats) m.emissiveIntensity = winI
      for (const m of sconceLitMats) m.emissiveIntensity = sconceI
      for (const m of sconceTransMats) m.emissiveIntensity = sputterI

      const glassOp = curNight > 0.02 ? 0.28 : 0.24
      const glassEm = curNight > 0.02 ? 0.28 * curNight : 0.0
      for (const m of glassMats) {
        m.emissive.setHex(0xffb45c)
        m.emissiveIntensity = glassEm
        m.opacity = glassOp
      }
    },
    applyQuality(tier: QualityTier) {
      curTier = tier
      aptLodDistSq = tier === 'medium' ? 28 * 28 : 185 * 185
      doorCullDistSq = tier === 'medium' ? 28 * 28 : 72 * 72
      const castWalls = curNight < 0.85 && (tier === 'high' ? !isFar(-33.75, APT_HERO_Z, 48 * 48) : !isFar(-33.75, APT_HERO_Z, 16 * 16))
      for (const p of full.body) p.castShadow = castWalls && isFacadePart(p.name)
      for (const p of lod1Pools) p.castShadow = false
      for (const p of doorPools) p.castShadow = false
    },
  }
}
