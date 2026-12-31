import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_BRAKING, FLAG_EMISSIVE, FLAG_SHINY } from '../../engine/abi'
import { createGroundLightPool, createLocalLightManager, type LocalLightSource } from '../../engine/local-lights'
import {
  composeInstanceMatrix, createMeshPool, disposeGltfGeometriesOnly,
  extractGltfPoolsPreserveMaps, extractLod1PoolsSharingMaterials, flushMeshPools,
} from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import type { SimTelemetry } from '../../engine/wasm'
import { MESH_FIREBALL, MESH_FUEL_CANOPY, MESH_FUEL_DOOR, MESH_FUEL_PUMP, MESH_FUEL_STORE } from '../world-abi'

const CAP_STORE = 2
const CAP_CANOPY = 2
const CAP_PUMP = 4
const CAP_DOOR = 4
const CAP_FIREBALL = 32

function createApronTexture(): THREE.CanvasTexture {
  const w = 512, h = 512
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  const r = 42, pad = 6
  const traceRounded = (inset: number, rad: number) => {
    const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset
    ctx.beginPath()
    ctx.moveTo(x0 + rad, y0); ctx.lineTo(x1 - rad, y0); ctx.quadraticCurveTo(x1, y0, x1, y0 + rad)
    ctx.lineTo(x1, y1 - rad); ctx.quadraticCurveTo(x1, y1, x1 - rad, y1)
    ctx.lineTo(x0 + rad, y1); ctx.quadraticCurveTo(x0, y1, x0, y1 - rad)
    ctx.lineTo(x0, y0 + rad); ctx.quadraticCurveTo(x0, y0, x0 + rad, y0); ctx.closePath()
  }
  ctx.save(); traceRounded(pad, r); ctx.clip()
  ctx.fillStyle = '#58595b'; ctx.fillRect(0, 0, w, h)
  let seed = 1337
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
  for (let i = 0; i < 9000; i++) {
    const x = rand() * w, y = rand() * h, v = 74 + Math.floor(rand() * 44)
    ctx.fillStyle = `rgba(${v},${v},${v - 2},0.32)`; ctx.fillRect(x, y, 2, 2)
  }
  // Curved tire wear tracks along inner & outer drive-through lanes
  ctx.strokeStyle = 'rgba(42, 42, 44, 0.28)'; ctx.lineWidth = 22
  for (const laneX of [126, 386]) {
    ctx.beginPath(); ctx.moveTo(laneX - 20, 0); ctx.bezierCurveTo(laneX + 12, 160, laneX + 12, 352, laneX - 20, 512); ctx.stroke()
  }
  // Subtle oil stains & shallow puddle sheen near pump bays
  for (const [ox, oy, rad] of [[156, 200, 44], [356, 312, 48], [256, 130, 32], [190, 390, 36]]) {
    const g = ctx.createRadialGradient(ox, oy, 4, ox, oy, rad)
    g.addColorStop(0, 'rgba(34,35,38,0.34)'); g.addColorStop(0.55, 'rgba(52,54,56,0.18)'); g.addColorStop(1, 'rgba(40,40,42,0)')
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, rad, 0, Math.PI * 2); ctx.fill()
  }
  // Fine weathered asphalt hairline cracks
  ctx.strokeStyle = 'rgba(36,36,38,0.40)'; ctx.lineWidth = 1.6
  for (const [sx, sy, dx, dy] of [[68, 92, 92, 44], [344, 108, -74, 58], [94, 344, 86, -34], [362, 420, -68, -42]]) {
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + dx * 0.45, sy + dy * 0.6); ctx.lineTo(sx + dx, sy + dy); ctx.stroke()
  }
  // Soft feathered warm-grey curb transition
  ctx.strokeStyle = 'rgba(136, 134, 126, 0.48)'; ctx.lineWidth = 30; traceRounded(pad + 6, r - 4); ctx.stroke()
  // Faded yellow drive-lane stripes
  ctx.fillStyle = 'rgba(218,176,66,0.68)'
  ctx.fillRect(68, 52, 11, h - 104); ctx.fillRect(w - 79, 52, 11, h - 104)
  for (let y = 66; y < h - 84; y += 52) ctx.fillRect(w * 0.5 - 4, y, 8, 28)
  ctx.restore()
  // Soft weathered concrete curb lip blended into road
  ctx.strokeStyle = '#928f88'; ctx.lineWidth = 12; traceRounded(pad + 8, r - 2); ctx.stroke()
  ctx.strokeStyle = 'rgba(56,56,58,0.34)'; ctx.lineWidth = 2; traceRounded(pad + 14, r - 8); ctx.stroke()
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true
  return tex
}

function createFireballTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, size, size)
  const cx = size * 0.5, cy = size * 0.52
  // Soft translucent wispy warm smoke fading cleanly to alpha=0 well inside quad bounds (zero black donut rim).
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (i % 2) * 0.28
    const dist = 10 + (i % 3) * 6, rad = 22 + (i % 2) * 8
    const rx = cx + Math.cos(a) * dist, ry = cy + Math.sin(a) * dist - 4
    const g = ctx.createRadialGradient(rx, ry, 2, rx, ry, rad)
    g.addColorStop(0.0, 'rgba(92, 56, 36, 0.38)')
    g.addColorStop(0.6, 'rgba(64, 48, 40, 0.16)')
    g.addColorStop(1.0, 'rgba(42, 34, 30, 0.0)')
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(rx, ry, rad, 0, Math.PI * 2); ctx.fill()
  }
  // Irregular jagged hot-gold/orange flame tongues radiating from center
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 - 0.15
    const len = 30 + (i % 3) * 9, spread = 0.28
    const tipX = cx + Math.cos(a) * len, tipY = cy + Math.sin(a) * len - 3
    const g = ctx.createRadialGradient(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8, 2, tipX, tipY, 20)
    g.addColorStop(0.0, 'rgba(255, 224, 118, 0.92)')
    g.addColorStop(0.5, 'rgba(255, 118, 24, 0.68)')
    g.addColorStop(1.0, 'rgba(214, 62, 16, 0.0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a - spread) * 14, cy + Math.sin(a - spread) * 14)
    ctx.quadraticCurveTo(tipX, tipY, cx + Math.cos(a + spread) * 14, cy + Math.sin(a + spread) * 14); ctx.fill()
  }
  const core = ctx.createRadialGradient(cx, cy + 2, 1, cx, cy, 32)
  core.addColorStop(0.0, 'rgba(255, 248, 198, 1.0)')
  core.addColorStop(0.32, 'rgba(255, 168, 48, 0.95)')
  core.addColorStop(0.68, 'rgba(224, 72, 18, 0.65)')
  core.addColorStop(1.0, 'rgba(180, 46, 16, 0.0)')
  ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, 32, 0, Math.PI * 2); ctx.fill()
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true
  return tex
}

function attachFireballAlphaShader(mat: THREE.MeshBasicMaterial, key: string): void {
  chainOnBeforeCompile(mat, key, (shader) => {
    shader.vertexShader = 'attribute float aOpacity;\nvarying float vFbOp;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFbOp = aOpacity;')
    shader.fragmentShader = 'varying float vFbOp;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= clamp(vFbOp, 0.0, 1.0);')
  })
}

export async function createFuelSlice(
  ctx: SliceContext,
  gltfLoader: GLTFLoader,
): Promise<RenderSlice> {
  const { scene, camera } = ctx
  const [storeGltf, storeLod1Gltf, canopyGltf, pumpGltf, doorGltf] = await Promise.all([
    gltfLoader.loadAsync('./assets/fuel_store.glb'),
    gltfLoader.loadAsync('./assets/fuel_store_lod1.glb'),
    gltfLoader.loadAsync('./assets/fuel_canopy.glb'),
    gltfLoader.loadAsync('./assets/fuel_pump.glb'),
    gltfLoader.loadAsync('./assets/fuel_door.glb'),
  ])

  const trackedTextures: THREE.Texture[] = []
  const ownedMaterials: THREE.Material[] = []

  const signEmissiveMats: THREE.MeshStandardMaterial[] = []
  const storeLightMats: THREE.MeshStandardMaterial[] = []
  const storePools = Array.from(extractGltfPoolsPreserveMaps(storeGltf.scene, CAP_STORE, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        if (name === 'fuel_store_glass') {
          mat.transparent = true; mat.opacity = 0.56; mat.depthWrite = false; mat.roughness = 0.05; mat.envMapIntensity = 2.6
        } else if (name === 'fuel_store_sign') {
          mat.toneMapped = false; mat.emissiveIntensity = 1.65; signEmissiveMats.push(mat)
        } else if (name === 'fuel_store_lights') {
          mat.toneMapped = false; mat.emissiveIntensity = 1.4; storeLightMats.push(mat)
        }
      }
    },
  }).entries()).map(([name, pool]) => {
    pool.castShadow = name.startsWith('fuel_store_walls')
    return pool
  })
  disposeGltfGeometriesOnly(storeGltf.scene)
  const storeLod1Pools = extractLod1PoolsSharingMaterials(storeLod1Gltf.scene, CAP_STORE, scene, storePools, { nameSuffix: '_lod1' })

  const canopyLightMats: THREE.MeshStandardMaterial[] = []
  const canopyPools = Array.from(extractGltfPoolsPreserveMaps(canopyGltf.scene, CAP_CANOPY, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (name === 'fuel_canopy_lights' && mat instanceof THREE.MeshStandardMaterial) {
        mat.toneMapped = false; mat.emissiveIntensity = 1.3; canopyLightMats.push(mat)
      }
    },
  }).entries()).map(([name, pool]) => {
    pool.castShadow = name.startsWith('fuel_canopy_body')
    return pool
  })
  disposeGltfGeometriesOnly(canopyGltf.scene)

  const pumpDisplayMats: THREE.MeshStandardMaterial[] = []
  const pumpBodyPools: THREE.InstancedMesh[] = []
  let pumpDisplayLitPool: THREE.InstancedMesh | null = null
  for (const [name, pool] of extractGltfPoolsPreserveMaps(pumpGltf.scene, CAP_PUMP, true, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, mName) {
      if (mName === 'fuel_pump_display' && mat instanceof THREE.MeshStandardMaterial) {
        mat.toneMapped = false; mat.emissiveIntensity = 1.5; pumpDisplayMats.push(mat)
      }
    },
  }).entries()) {
    pool.castShadow = false
    if (name.startsWith('fuel_pump_display') && !pumpDisplayLitPool) pumpDisplayLitPool = pool
    else pumpBodyPools.push(pool)
  }
  if (!pumpDisplayLitPool) throw new Error("Missing expected mesh 'fuel_pump_display' in fuel_pump.glb")
  const pumpDispOffMat = (pumpDisplayLitPool.material as THREE.MeshStandardMaterial).clone()
  pumpDispOffMat.emissiveIntensity = 0.0
  pumpDispOffMat.toneMapped = true
  ownedMaterials.push(pumpDispOffMat)
  const pumpDisplayOffPool = createMeshPool(pumpDisplayLitPool.geometry, pumpDispOffMat, CAP_PUMP, {
    scene, castShadow: false, receiveShadow: true,
  })
  const pumpPools: THREE.InstancedMesh[] = [...pumpBodyPools, pumpDisplayLitPool, pumpDisplayOffPool]
  disposeGltfGeometriesOnly(pumpGltf.scene)

  const doorPools = Array.from(extractGltfPoolsPreserveMaps(doorGltf.scene, CAP_DOOR, false, true, {
    ctx, trackedTextures, ownedMaterials, vertexColors: false,
    onMaterial(mat, name) {
      if (name === 'fuel_door_glass' && mat instanceof THREE.MeshStandardMaterial) {
        mat.transparent = true; mat.opacity = 0.42; mat.depthWrite = false; mat.roughness = 0.04; mat.envMapIntensity = 2.4
      }
    },
  }).values())
  disposeGltfGeometriesOnly(doorGltf.scene)

  // Budgeted shared LocalLightManager (maxActive=2: canopy/blast + store interior, Blood-driven coords).
  const lightManager = createLocalLightManager(scene, 2)
  const groundPools = createGroundLightPool(2, scene)
  const lightSources: LocalLightSource[] = [
    { x: 0, y: 3.4, z: 0, color: 0xffd28e, intensity: 0, distance: 15, decay: 1.5 },
    { x: 0, y: 2.6, z: 0, color: 0xffe4b8, intensity: 0, distance: 11, decay: 1.6 },
  ]

  const fbTex = createFireballTexture()
  trackedTextures.push(fbTex)
  const fbGeo = new THREE.PlaneGeometry(1.6, 1.6)
  const fbOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_FIREBALL), 1)
  fbGeo.setAttribute('aOpacity', fbOpacityAttr)
  const fbMat = new THREE.MeshBasicMaterial({
    map: fbTex, color: 0xffffff, transparent: true, depthWrite: false,
    blending: THREE.NormalBlending, toneMapped: true, side: THREE.DoubleSide,
  })
  attachFireballAlphaShader(fbMat, 'fuel-fireball-v2')
  ownedMaterials.push(fbMat)
  const fbPool = createMeshPool(fbGeo, fbMat, CAP_FIREBALL, { scene })

  // Flush dark-asphalt drive-through forecourt apron (Blood-positioned from canopyX/canopyZ).
  const apronTex = createApronTexture()
  trackedTextures.push(apronTex)
  const apronGeo = new THREE.PlaneGeometry(7.95, 13.6)
  apronGeo.rotateX(-Math.PI / 2)
  const apronMat = new THREE.MeshStandardMaterial({
    map: apronTex, roughness: 0.88, metalness: 0.0, alphaTest: 0.5,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  ctx.setupMaterial(apronMat)
  ownedMaterials.push(apronMat)
  const apronMesh = new THREE.Mesh(apronGeo, apronMat)
  apronMesh.name = 'fuel_forecourt_apron'
  apronMesh.receiveShadow = true
  apronMesh.castShadow = false
  apronMesh.visible = false
  scene.add(apronMesh)

  const allPools: THREE.InstancedMesh[] = [...storePools, ...storeLod1Pools, ...canopyPools, ...pumpPools, ...doorPools, fbPool]

  const tmpPos = new THREE.Vector3(), tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ'), tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3(), tmpMat = new THREE.Matrix4(), tmpColor = new THREE.Color(), focusPos = new THREE.Vector3()
  tmpColor.setRGB(1, 1, 1)
  fbPool.setColorAt(0, tmpColor)
  pumpDisplayOffPool.setColorAt(0, tmpColor)

  let storeHi = 0, storeLo = 0, canopyCount = 0, pumpCount = 0, pumpDispLitCount = 0, pumpDispOffCount = 0, doorCount = 0, fbCount = 0
  let storeLit = false, alarmOn = false, canopyLit = false, anyIgniting = false
  let storeX = 0, storeZ = 0, canopyX = 0, canopyZ = 0, fbSumX = 0, fbSumZ = 0
  let curTick = 0, curNight = 0, lodDistSq = 65 * 65

  const handleStore: InstanceHandler = (buf, o) => {
    storeX = buf[o + 1]; storeZ = buf[o + 3]
    const dx = storeX - camera.position.x, dz = storeZ - camera.position.z
    const far = dx * dx + dz * dz > lodDistSq, idx = far ? storeLo : storeHi
    if (idx >= CAP_STORE) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const fl = Math.round(buf[o + 13])
    storeLit = (fl & FLAG_EMISSIVE) !== 0
    alarmOn = (fl & FLAG_SHINY) !== 0
    for (const p of far ? storeLod1Pools : storePools) p.setMatrixAt(idx, tmpMat)
    if (far) storeLo++; else storeHi++
  }

  const handleCanopy: InstanceHandler = (buf, o) => {
    if (canopyCount >= CAP_CANOPY) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    canopyX = buf[o + 1]; canopyZ = buf[o + 3]
    canopyLit = (Math.round(buf[o + 13]) & FLAG_EMISSIVE) !== 0
    for (const p of canopyPools) p.setMatrixAt(canopyCount, tmpMat)
    canopyCount++
  }

  const handlePump: InstanceHandler = (buf, o) => {
    if (pumpCount >= CAP_PUMP) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    const fl = Math.round(buf[o + 13])
    const isIntact = (fl & FLAG_EMISSIVE) !== 0
    if (isIntact && (fl & FLAG_BRAKING) !== 0) anyIgniting = true
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12], THREE.SRGBColorSpace)
    for (const p of pumpBodyPools) {
      p.setMatrixAt(pumpCount, tmpMat)
      p.setColorAt(pumpCount, tmpColor)
    }
    if (isIntact) {
      pumpDisplayLitPool.setMatrixAt(pumpDispLitCount, tmpMat)
      pumpDisplayLitPool.setColorAt(pumpDispLitCount, tmpColor)
      pumpDispLitCount++
    } else {
      pumpDisplayOffPool.setMatrixAt(pumpDispOffCount, tmpMat)
      pumpDisplayOffPool.setColorAt(pumpDispOffCount, tmpColor)
      pumpDispOffCount++
    }
    pumpCount++
  }

  const handleDoor: InstanceHandler = (buf, o) => {
    if (doorCount >= CAP_DOOR) return
    composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
    for (const p of doorPools) p.setMatrixAt(doorCount, tmpMat)
    doorCount++
  }

  const handleFireball: InstanceHandler = (buf, o) => {
    if (fbCount >= CAP_FIREBALL) return
    fbSumX += buf[o + 1]; fbSumZ += buf[o + 3]
    tmpPos.set(buf[o + 1], buf[o + 2], buf[o + 3])
    tmpQuat.copy(camera.quaternion)
    tmpScale.set(buf[o + 7], buf[o + 8], 1)
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    fbPool.setMatrixAt(fbCount, tmpMat)
    tmpColor.setRGB(buf[o + 10] * 2.2, buf[o + 11] * 1.55, buf[o + 12] * 0.55)
    fbPool.setColorAt(fbCount, tmpColor)
    fbOpacityAttr.setX(fbCount, buf[o + 13])
    fbCount++
  }

  return {
    id: 'vice-fuel',
    handlers: [
      [MESH_FUEL_STORE, handleStore],
      [MESH_FUEL_CANOPY, handleCanopy],
      [MESH_FUEL_PUMP, handlePump],
      [MESH_FUEL_DOOR, handleDoor],
      [MESH_FIREBALL, handleFireball],
    ],
    trackedTextures,
    beginFrame(atmosphere: AtmosphereState, telemetry: SimTelemetry) {
      storeHi = 0; storeLo = 0; canopyCount = 0; pumpCount = 0; pumpDispLitCount = 0; pumpDispOffCount = 0; doorCount = 0; fbCount = 0
      storeLit = false; alarmOn = false; canopyLit = false; anyIgniting = false
      fbSumX = 0; fbSumZ = 0
      curTick = telemetry.tick
      curNight = Math.max(0, Math.min(1, atmosphere.headlightIntensity))
    },
    endFrame() {
      const storeTotal = storeHi + storeLo
      for (const p of storePools) p.count = storeHi
      for (const p of storeLod1Pools) p.count = storeLo
      for (const p of canopyPools) p.count = canopyCount
      for (const p of pumpBodyPools) p.count = pumpCount
      pumpDisplayLitPool.count = pumpDispLitCount
      pumpDisplayOffPool.count = pumpDispOffCount
      for (const p of doorPools) p.count = doorCount
      fbPool.count = fbCount
      if (fbCount > 0) fbOpacityAttr.needsUpdate = true
      flushMeshPools(allPools)
      apronMesh.visible = canopyCount > 0
      if (canopyCount > 0) apronMesh.position.set(canopyX - 0.025, 0.015, canopyZ)

      // Strictly respect WorldClock Day=OFF (0.0) emissive contract & radiate richly at Dusk/Night.
      const signGain = (storeLit || canopyLit) ? curNight * 4.4 : 0.0
      const blink = alarmOn && (Math.floor(curTick * 0.16) % 2 === 0)
      for (const m of signEmissiveMats) {
        if (m.emissiveMap) {
          m.emissive.setHex(blink ? 0xff4030 : 0xffffff)
          m.emissiveIntensity = blink ? 2.6 : signGain
        } else {
          m.emissive.setHex(blink ? 0xff2620 : 0xff9b78)
          m.emissiveIntensity = blink ? 3.0 : signGain
        }
      }
      for (const m of storeLightMats) m.emissiveIntensity = storeLit ? 3.0 * Math.max(0.55, curNight) : 0.0
      for (const m of canopyLightMats) m.emissiveIntensity = canopyLit ? 3.4 * curNight : 0.0
      for (const m of pumpDisplayMats) m.emissiveIntensity = pumpDispLitCount > 0 ? (anyIgniting ? 3.4 : (canopyLit ? 2.2 * Math.max(0.45, curNight) : 0.0)) : 0.0

      const canopyI = canopyCount > 0 && (canopyLit || fbCount > 0) ? (fbCount > 0 ? 38 : 34 * curNight) : 0
      const storeI = storeTotal > 0 && (storeLit || alarmOn) ? 26 : 0
      lightSources[0].x = fbCount > 0 ? fbSumX / fbCount : canopyX
      lightSources[0].z = fbCount > 0 ? fbSumZ / fbCount : canopyZ
      lightSources[0].color = fbCount > 0 ? 0xff7b28 : 0xffd28e
      lightSources[0].intensity = canopyI
      lightSources[1].x = storeX
      lightSources[1].z = storeZ
      lightSources[1].color = blink ? 0xff3028 : 0xffe4b8
      lightSources[1].intensity = storeI
      focusPos.copy(camera.position)
      lightManager.update(focusPos, lightSources)

      let gIdx = 0
      if (canopyCount > 0 && (canopyLit || fbCount > 0)) {
        groundPools.setLightPool(gIdx++, lightSources[0].x, 0.03, lightSources[0].z, 8.4, fbCount > 0 ? 0xff8030 : 0xffcf86, fbCount > 0 ? 0.82 : 0.84 * curNight)
      }
      if (storeTotal > 0 && (storeLit || alarmOn)) {
        groundPools.setLightPool(gIdx++, storeX + 0.4, 0.04, storeZ, 5.2, blink ? 0xff382c : 0xffe2b0, 0.68)
      }
      groundPools.setCount(gIdx)
    },
    applyQuality(tier: QualityTier) {
      lodDistSq = tier === 'medium' ? 185 * 185 : 220 * 220
      lightManager.setMaxActive(tier === 'medium' ? 1 : 2)
      for (const p of storePools) p.castShadow = tier === 'high' && p.name.startsWith('fuel_store_walls')
      for (const p of canopyPools) p.castShadow = tier === 'high' && p.name.startsWith('fuel_canopy_body')
      for (const p of pumpPools) p.castShadow = false
    },
    dispose() {
      const disposedGeos = new Set<THREE.BufferGeometry>()
      for (const p of allPools) {
        scene.remove(p)
        if (!disposedGeos.has(p.geometry)) { disposedGeos.add(p.geometry); p.geometry.dispose() }
      }
      scene.remove(apronMesh)
      apronGeo.dispose()
      for (const m of ownedMaterials) m.dispose()
      for (const t of trackedTextures) t.dispose()
      lightManager.dispose()
      groundPools.dispose()
    },
  }
}
