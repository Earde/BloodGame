import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { AudioEngine, type AudioTelemetry } from './audio'
import { createEnvironment, type QualityTier, type RenderMode } from './environment'
import { P2PNet, type NetMode, type NetStatus, type SignalKind } from './net'
import { createVfx } from './vfx'
import {
  FLAG_BRAKING,
  FLAG_EMISSIVE,
  INPUT_BRAKE,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_THROTTLE,
  INSTANCE_STRIDE,
  MESH_CAR,
  MESH_ROAD,
  MESH_SKID,
  MESH_SMOKE,
  SimBridge,
  type PlayerState,
  type SimTelemetry,
} from './wasm'

const QUALITY_STORAGE_KEY = 'bloodgame-quality'

const CAP_BOX = 64
const CAP_CAR = 32
const CAP_ROAD = 4
const CAP_SMOKE = 64
const CAP_SKID = 128

interface DebugTelemetry extends SimTelemetry {
  quality: QualityTier
  renderMode: RenderMode
  instanceCount: number
  drawCalls: number
  triangles: number
  textureVramMB: number
}

interface GameDebugApi {
  ready: boolean
  setPaused: (paused: boolean) => void
  setInput: (inputBits: number) => void
  setTimeOfDay: (hours: number) => DebugTelemetry
  setQuality: (tier: QualityTier) => DebugTelemetry
  getQuality: () => QualityTier
  setRenderMode: (mode: RenderMode) => DebugTelemetry
  setCalibrationRig: (visible: boolean, x?: number, y?: number, z?: number) => DebugTelemetry
  addPlayer: (playerId: number) => DebugTelemetry
  removePlayer: (playerId: number) => DebugTelemetry
  reset: (seed?: number) => DebugTelemetry
  stepTicks: (inputBits: number, count: number, dtMs?: number) => DebugTelemetry
  setCamera: (pos: [number, number, number], target: [number, number, number]) => DebugTelemetry
  useChaseCamera: () => DebugTelemetry
  getTelemetry: () => DebugTelemetry
  getAudioTelemetry: () => AudioTelemetry
  getPlayers: () => PlayerState[]
  getNetStatus: () => NetStatus
  sampleCanvasStats: () => { nonZeroRatio: number; variance: number; uniqueSampleColors: number }
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugApi
  }
}

function createWorkerTicker(intervalMs: number, onTick: () => void): () => void {
  const code = `const id = setInterval(() => postMessage(0), ${intervalMs}); self.onmessage = () => clearInterval(id);`
  const blob = new Blob([code], { type: 'application/javascript' })
  const url = URL.createObjectURL(blob)
  const worker = new Worker(url)
  worker.onmessage = onTick
  return () => {
    worker.postMessage(1)
    worker.terminate()
    URL.revokeObjectURL(url)
  }
}

function isQualityTier(v: string | null | undefined): v is QualityTier {
  return v === 'low' || v === 'medium' || v === 'high'
}

function formatClock(hours: number): string {
  const w = ((hours % 24) + 24) % 24
  const hh = Math.floor(w)
  const mm = Math.floor((w - hh) * 60)
  const phase = w >= 19.0 || w < 5.5 ? 'NIGHT' : w >= 18.2 ? 'DUSK' : w >= 17.0 ? 'GOLDEN' : w < 6.3 ? 'DAWN' : 'DAY'
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${phase}`
}

function disposeGltfScene(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose()
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) m.dispose()
    }
  })
}

function estimateTextureVramMB(textures: Iterable<THREE.Texture>, extraBytes = 0): number {
  let bytes = extraBytes
  for (const t of textures) {
    const img = t.image as { width?: number; height?: number } | undefined
    if (img?.width && img?.height) bytes += img.width * img.height * 5.33
  }
  return Number((bytes / (1024 * 1024)).toFixed(2))
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  const rawMode = params.get('mode')
  const mode: NetMode = rawMode === 'host' || rawMode === 'client' ? rawMode : 'solo'
  const room = params.get('room') || 'default'
  const signal: SignalKind = params.get('signal') === 'http' ? 'http' : 'broadcast'

  const qParam = params.get('quality')
  const qSaved = (() => { try { return window.localStorage.getItem(QUALITY_STORAGE_KEY) } catch { return null } })()
  let quality: QualityTier = isQualityTier(qParam) ? qParam : isQualityTier(qSaved) ? qSaved : 'medium'

  const canvas = document.getElementById('scene') as HTMLCanvasElement | null
  if (!canvas) throw new Error('Missing #scene canvas element')

  const hudNet = document.getElementById('hud-net')!
  const hudTime = document.getElementById('hud-time')!
  const hudPlayers = document.getElementById('hud-players')!
  const hudPerfPill = document.getElementById('perf-pill')!
  const hudSpeedNum = document.getElementById('hud-speed-num')!
  const btnTime = document.getElementById('btn-time') as HTMLButtonElement
  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement
  const qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#quality-bar button[data-quality]'))

  // antialias: false because SMAAEffect handles anti-aliasing in renderer-core composer.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.info.autoReset = false
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.96
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  const maxAniso = renderer.capabilities.getMaxAnisotropy()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 800)

  const texLoader = new THREE.TextureLoader()
  const gltfLoader = new GLTFLoader()

  const [sim, env, ferrariAoTex, carGltf] = await Promise.all([
    SimBridge.load('./sim.wasm', 42),
    createEnvironment(renderer, scene, camera, maxAniso),
    texLoader.loadAsync('./assets/textures/ferrari_ao.png'),
    gltfLoader.loadAsync('./assets/sports_car.glb'),
  ])

  const trackedTextures = new Set<THREE.Texture>([...env.trackedTextures, ferrariAoTex])

  const audio = new AudioEngine()
  const tmpTel: SimTelemetry = sim.readTelemetry()
  audio.syncCounters(tmpTel)

  const makePool = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow: boolean, receiveShadow: boolean, cap: number) => {
    const mesh = new THREE.InstancedMesh(geo, mat, cap)
    mesh.count = 0
    mesh.castShadow = castShadow
    mesh.receiveShadow = receiveShadow
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  }

  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1)
  const discGeo = new THREE.PlaneGeometry(1, 1)
  discGeo.rotateX(-Math.PI / 2)

  const vfx = createVfx(scene, ferrariAoTex, {
    car: CAP_CAR,
    smoke: CAP_SMOKE,
    skid: CAP_SKID,
  }, discGeo)
  for (const t of vfx.trackedTextures) trackedTextures.add(t)

  const boxMatteMat = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0.02, envMapIntensity: 0.16 })
  env.pipeline.setupMaterial(boxMatteMat)
  const boxEmissiveMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })

  const boxMattePool = makePool(unitBoxGeo, boxMatteMat, false, true, CAP_BOX)
  const boxEmissivePool = makePool(unitBoxGeo, boxEmissiveMat, false, false, CAP_BOX)
  const roadPool = makePool(unitBoxGeo, env.roadMat, false, true, CAP_ROAD)

  carGltf.scene.updateMatrixWorld(true)
  const carMeshes = new Map<string, THREE.BufferGeometry>()
  carGltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry.clone()
      geo.applyMatrix4(obj.matrixWorld)
      carMeshes.set(obj.name, geo)
    }
  })

  const carBodyPool = makePool(carMeshes.get('car_body')!, env.carBodyMat, true, true, CAP_CAR)
  const carGlassPool = makePool(carMeshes.get('car_glass')!, env.carGlassMat, true, true, CAP_CAR)
  const carTiresPool = makePool(carMeshes.get('car_tires')!, env.carTiresMat, true, true, CAP_CAR)
  const carRimsPool = makePool(carMeshes.get('car_rims')!, env.carRimsMat, false, true, CAP_CAR)
  const carTrimPool = makePool(carMeshes.get('car_trim')!, env.carTrimMat, false, true, CAP_CAR)
  const carHeadlightPool = makePool(carMeshes.get('car_headlights')!, env.carHeadlightMat, false, false, CAP_CAR)
  const carTaillightPool = makePool(carMeshes.get('car_taillights')!, env.carTaillightMat, false, false, CAP_CAR)

  disposeGltfScene(carGltf.scene)

  const baseTextureVramMB = estimateTextureVramMB(trackedTextures, env.extraVramBytes)

  const ownedPools: THREE.InstancedMesh[] = [
    boxMattePool, boxEmissivePool, roadPool,
    carBodyPool, carGlassPool, carTiresPool, carRimsPool, carTrimPool, carHeadlightPool, carTaillightPool,
  ]
  const allPools: THREE.InstancedMesh[] = [...ownedPools, ...vfx.allPools]

  let currentTlBase = 1.6
  let currentTlBrake = 3.4

  function applyQualityTier(nextTier: QualityTier): void {
    quality = nextTier
    env.applyQuality(quality)
    const castCarShadow = quality !== 'low'
    carBodyPool.castShadow = castCarShadow
    carGlassPool.castShadow = castCarShadow
    carTiresPool.castShadow = castCarShadow
    env.pipeline.resize(window.innerWidth, window.innerHeight)
    for (const btn of qualityButtons) btn.classList.toggle('active', btn.dataset.quality === quality)
    try { window.localStorage.setItem(QUALITY_STORAGE_KEY, quality) } catch { /* noop */ }
  }

  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()

  let paused = false
  let manualCamera = false
  let forcedInputBits: number | null = null
  let lastInstanceCount = 0
  let lastDrawCalls = 0
  let lastTriangles = 0
  let lastFpsSampleTime = performance.now()
  let fpsFrames = 0
  let currentFps = 0
  let hostTickCounter = 0

  let lastWallBumpSeqSent = 0
  let lastResetSeqSent = 0
  let firstSnapshotSynced = false

  const tmpNetStatus: NetStatus = {
    mode, room, signal, peerId: '', localPlayerId: 0, connected: false, peerCount: 0,
    iceState: 'n/a', dataChannelState: 'n/a', snapshotsSent: 0, snapshotsReceived: 0,
    inputsSent: 0, inputsReceived: 0, worldEventsSent: 0, worldEventsReceived: 0,
  }

  const timePresets = [13.0, 17.6, 18.6, 21.5]
  let timePresetIdx = 1

  const resetEventTrackers = () => {
    sim.readTelemetryInto(tmpTel)
    lastWallBumpSeqSent = tmpTel.sfx.wallBumpSeq
    lastResetSeqSent = tmpTel.sfx.resetSeq
  }

  const drainHostWorldEvents = () => {
    const s = tmpTel.sfx
    while (lastWallBumpSeqSent < s.wallBumpSeq) {
      lastWallBumpSeqSent++
      net.broadcastWorldEvent({ type: 'wall_bump', seq: lastWallBumpSeqSent })
    }
    while (lastResetSeqSent < s.resetSeq) {
      lastResetSeqSent++
      net.broadcastWorldEvent({ type: 'reset', seq: lastResetSeqSent })
    }
  }

  const pressedKeys = new Set<string>()
  const unlockAndCycleTime = () => {
    if (mode === 'client') return
    audio.unlock()
    timePresetIdx = (timePresetIdx + 1) % timePresets.length
    const nextH = timePresets[timePresetIdx]
    sim.setTimeOfDay(nextH)
    if (mode === 'host') {
      net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: nextH })
      net.broadcastSnapshot(sim.writeSnapshotBytes())
    }
    renderFrame()
  }

  const doHostOrSoloReset = (seed = 42) => {
    manualCamera = false
    sim.reset(seed)
    resetEventTrackers()
    audio.syncCounters(tmpTel)
    if (mode === 'host') {
      net.broadcastWorldEvent({ type: 'reset', seq: lastResetSeqSent })
      net.broadcastSnapshot(sim.writeSnapshotBytes())
    }
    renderFrame()
  }

  const toggleMute = () => {
    audio.unlock()
    const next = !audio.isMuted()
    audio.setMuted(next)
    btnMute.textContent = next ? 'SFX OFF' : 'SFX ON'
    btnMute.classList.toggle('active', !next)
  }
  btnMute.classList.add('active')
  btnTime.addEventListener('click', unlockAndCycleTime)
  btnMute.addEventListener('click', toggleMute)
  for (const btn of qualityButtons) {
    btn.addEventListener('click', () => {
      const nextTier = btn.dataset.quality
      if (isQualityTier(nextTier)) { applyQualityTier(nextTier); renderFrame() }
    })
  }

  window.addEventListener('keydown', (e) => {
    audio.unlock()
    const k = e.key.toLowerCase()
    pressedKeys.add(k)
    if (k === 'r' && mode !== 'client') doHostOrSoloReset(42)
    else if (k === 't' && mode !== 'client') unlockAndCycleTime()
    else if (k === 'm') toggleMute()
  })
  window.addEventListener('keyup', (e) => pressedKeys.delete(e.key.toLowerCase()))
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    env.pipeline.resize(window.innerWidth, window.innerHeight)
    renderFrame()
  })

  function readInputBits(): number {
    if (forcedInputBits !== null) return forcedInputBits
    let bits = 0
    if (pressedKeys.has('w') || pressedKeys.has('arrowup')) bits |= INPUT_THROTTLE
    if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) bits |= INPUT_BRAKE
    if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) bits |= INPUT_LEFT
    if (pressedKeys.has('d') || pressedKeys.has('arrowright')) bits |= INPUT_RIGHT
    return bits
  }

  const net = new P2PNet(mode, room, signal, {
    onAssignedPlayer(playerId) { sim.setLocalPlayer(playerId) },
    onPeerJoin(playerId) { sim.addPlayer(playerId); net.broadcastSnapshot(sim.writeSnapshotBytes()) },
    onPeerLeave(playerId) { sim.removePlayer(playerId); net.broadcastSnapshot(sim.writeSnapshotBytes()) },
    onPeerInput(playerId, inputBits) { sim.setPlayerInput(playerId, inputBits) },
    onSnapshot(floats) {
      sim.applySnapshot(floats)
      if (!firstSnapshotSynced) {
        firstSnapshotSynced = true
        sim.readTelemetryInto(tmpTel)
        audio.syncCounters(tmpTel)
      }
    },
    onWorldEvent(ev) {
      if (ev.type === 'wall_bump') audio.recordRemoteEvent('wall_bump')
      else if (ev.type === 'reset') audio.recordRemoteEvent('reset')
      else if (ev.type === 'time_changed') sim.setTimeOfDay(ev.timeOfDay)
    },
  })

  applyQualityTier(quality)

  let stopTicker: (() => void) | null = null
  if (mode === 'host') {
    stopTicker = createWorkerTicker(16, () => {
      if (paused) return
      sim.setPlayerInput(0, readInputBits())
      sim.stepWorld(16)
      sim.readTelemetryInto(tmpTel)
      drainHostWorldEvents()
      hostTickCounter++
      if (hostTickCounter % 2 === 0) net.broadcastSnapshot(sim.writeSnapshotBytes())
    })
  } else if (mode === 'client') {
    stopTicker = createWorkerTicker(33, () => { if (!paused) net.sendInput(readInputBits()) })
  }

  window.addEventListener('beforeunload', () => {
    stopTicker?.()
    const alreadyDisposedTex = new Set<THREE.Texture>([...env.trackedTextures, ...vfx.trackedTextures])
    vfx.dispose()
    env.dispose()
    for (const tex of trackedTextures) {
      if (!alreadyDisposedTex.has(tex)) tex.dispose()
    }
    const disposedGeos = new Set<THREE.BufferGeometry>()
    const disposedMats = new Set<THREE.Material>()
    for (const pool of ownedPools) {
      if (!disposedGeos.has(pool.geometry)) { disposedGeos.add(pool.geometry); pool.geometry.dispose() }
      const mats = Array.isArray(pool.material) ? pool.material : [pool.material]
      for (const m of mats) {
        if (!disposedMats.has(m)) { disposedMats.add(m); m.dispose() }
      }
    }
    unitBoxGeo.dispose()
    discGeo.dispose()
    renderer.dispose()
    audio.dispose()
    net.dispose()
    sim.dispose()
  })

  function syncPoolsFromWasm(): number {
    const { count, data } = sim.readInstances()
    let bm = 0, be = 0, rd = 0, sm = 0, sk = 0, cc = 0, cb = 0, hc = 0
    const hlOn = tmpTel.fx.headlightIntensity > 0.1

    for (let i = 0; i < count; i++) {
      const o = i * INSTANCE_STRIDE
      const kind = data[o]
      const px = data[o + 1], py = data[o + 2], pz = data[o + 3]
      const yaw = data[o + 4], pitch = data[o + 5], roll = data[o + 6]
      const sx = data[o + 7], sy = data[o + 8], sz = data[o + 9]
      const r = data[o + 10], g = data[o + 11], b = data[o + 12], flags = data[o + 13]

      tmpPos.set(px, py, pz)
      tmpEuler.set(pitch, yaw, roll, 'YXZ')
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(sx, sy, sz)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      tmpColor.setRGB(r, g, b)

      if (kind === MESH_CAR) {
        if (cc < CAP_CAR) {
          carBodyPool.setMatrixAt(cc, tmpMat)
          tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
          carBodyPool.setColorAt(cc, tmpColor)
          carGlassPool.setMatrixAt(cc, tmpMat)
          carTiresPool.setMatrixAt(cc, tmpMat)
          carRimsPool.setMatrixAt(cc, tmpMat)
          carTrimPool.setMatrixAt(cc, tmpMat)
          carHeadlightPool.setMatrixAt(cc, tmpMat)
          carTaillightPool.setMatrixAt(cc, tmpMat)
          const isBraking = (Math.round(flags) & FLAG_BRAKING) !== 0
          const tb = isBraking ? currentTlBrake : currentTlBase
          tmpColor.setRGB(tb, isBraking ? 0.015 : 0.01, isBraking ? 0.015 : 0.01)
          carTaillightPool.setColorAt(cc, tmpColor)
          cc++
        }
        if (cb < CAP_CAR) {
          tmpPos.set(px, Math.max(0.022, py + 0.020), pz)
          tmpEuler.set(0, yaw, 0, 'YXZ')
          tmpQuat.setFromEuler(tmpEuler)
          tmpScale.set(3.0, 1.0, 5.4)
          tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.carBlobPool.setMatrixAt(cb, tmpMat)
          cb++
        }
        if (hlOn && hc < CAP_CAR) {
          const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
          tmpPos.set(px + fx * 7.8, Math.max(0.032, py + 0.03), pz + fz * 7.8)
          tmpEuler.set(0, yaw, 0, 'YXZ')
          tmpQuat.setFromEuler(tmpEuler)
          tmpScale.set(1, 1, 1)
          tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.carHeadlightConePool.setMatrixAt(hc, tmpMat)
          hc++
        }
      } else if (kind === MESH_SKID) {
        if (sk < CAP_SKID) {
          vfx.skidPool.setMatrixAt(sk, tmpMat)
          vfx.skidOpacityAttr.setX(sk, Math.max(0.05, Math.min(1.0, flags)))
          sk++
        }
      } else if (kind === MESH_SMOKE) {
        if (sm < CAP_SMOKE) {
          tmpQuat.copy(camera.quaternion)
          tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.smokePool.setMatrixAt(sm, tmpMat)
          vfx.smokePool.setColorAt(sm, tmpColor)
          vfx.smokeOpacityAttr.setX(sm, Math.max(0.0, Math.min(1.0, flags)))
          sm++
        }
      } else if (kind === MESH_ROAD) {
        if (rd < CAP_ROAD) { roadPool.setMatrixAt(rd, tmpMat); rd++ }
      } else if ((Math.round(flags) & FLAG_EMISSIVE) !== 0) {
        if (be < CAP_BOX) { boxEmissivePool.setMatrixAt(be, tmpMat); boxEmissivePool.setColorAt(be, tmpColor); be++ }
      } else if (bm < CAP_BOX) {
        boxMattePool.setMatrixAt(bm, tmpMat)
        tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
        boxMattePool.setColorAt(bm, tmpColor)
        bm++
      }
    }

    boxMattePool.count = bm
    boxEmissivePool.count = be
    roadPool.count = rd
    vfx.skidPool.count = sk
    vfx.smokePool.count = sm
    carBodyPool.count = cc
    carGlassPool.count = cc
    carTiresPool.count = cc
    carRimsPool.count = cc
    carTrimPool.count = cc
    carHeadlightPool.count = cc
    carTaillightPool.count = cc
    vfx.carBlobPool.count = cb
    vfx.carHeadlightConePool.count = hc

    if (sm > 0) vfx.smokeOpacityAttr.needsUpdate = true
    if (sk > 0) vfx.skidOpacityAttr.needsUpdate = true

    for (const pool of allPools) {
      pool.visible = pool.count > 0
      if (pool.count > 0) {
        pool.instanceMatrix.needsUpdate = true
        if (pool.instanceColor) pool.instanceColor.needsUpdate = true
      }
    }
    return count
  }

  const tmpAtm = { hlBoost: 0, tlBaseBoost: 0, tlBrakeBoost: 0 }
  // Cache raw numeric/scalar HUD state BEFORE formatting display strings (zero idle string allocations).
  let lastHudMode: NetMode | null = null
  let lastHudPeerCount = -1
  let lastHudLocalPlayerId = -999
  let lastHudTimeMin = -1
  let lastHudPlayersNum = -1
  let lastHudDrawCalls = -1
  let lastHudFps = -1
  let lastHudSpeedKmh = -1

  let lastFrameTime = performance.now()
  let simAccumMs = 0

  function snapshotDebugTelemetry(): DebugTelemetry {
    const t = sim.readTelemetry()
    const shadowVramMB = quality === 'high' ? 16 : quality === 'medium' ? 4 : 0
    const textureVramMB = Number((baseTextureVramMB + shadowVramMB).toFixed(2))
    return {
      ...t,
      quality,
      renderMode: env.pipeline.getRenderMode(),
      instanceCount: lastInstanceCount,
      drawCalls: lastDrawCalls,
      triangles: lastTriangles,
      textureVramMB,
    }
  }

  function renderFrame(): void {
    sim.readTelemetryInto(tmpTel)
    const atm = env.applyAtmosphere(tmpTel.world.timeOfDay, tmpTel.fx.headlightIntensity, tmpAtm)
    currentTlBase = atm.tlBaseBoost
    currentTlBrake = atm.tlBrakeBoost
    vfx.hlOpacityUniform.value = tmpTel.fx.headlightIntensity * 0.95

    if (!manualCamera) {
      if (camera.fov !== tmpTel.fx.camFov) { camera.fov = tmpTel.fx.camFov; camera.updateProjectionMatrix() }
      camera.position.set(tmpTel.camera.pos[0], tmpTel.camera.pos[1], tmpTel.camera.pos[2])
      camera.lookAt(tmpTel.camera.target[0], tmpTel.camera.target[1], tmpTel.camera.target[2])
    } else if (camera.fov !== 56) {
      camera.fov = 56
      camera.updateProjectionMatrix()
    }

    const instanceCount = syncPoolsFromWasm()
    const activePlayers = sim.readActivePlayerCount()
    const netStatus = net.fillStatus(tmpNetStatus)

    audio.updateFromTelemetry(tmpTel, mode === 'client')

    renderer.info.reset()
    env.pipeline.render()

    lastInstanceCount = instanceCount
    lastDrawCalls = renderer.info.render.calls
    lastTriangles = renderer.info.render.triangles

    if (mode !== lastHudMode || netStatus.peerCount !== lastHudPeerCount || netStatus.localPlayerId !== lastHudLocalPlayerId) {
      lastHudMode = mode
      lastHudPeerCount = netStatus.peerCount
      lastHudLocalPlayerId = netStatus.localPlayerId
      hudNet.textContent = mode === 'solo' ? 'SOLO' : mode === 'host' ? `HOST (${netStatus.peerCount})` : `CLIENT #${netStatus.localPlayerId >= 0 ? netStatus.localPlayerId : '?'}`
    }
    const timeMin = Math.floor((((tmpTel.world.timeOfDay % 24) + 24) % 24) * 60)
    if (timeMin !== lastHudTimeMin) {
      lastHudTimeMin = timeMin
      hudTime.textContent = formatClock(tmpTel.world.timeOfDay)
    }
    if (activePlayers !== lastHudPlayersNum) {
      lastHudPlayersNum = activePlayers
      hudPlayers.textContent = String(activePlayers)
    }
    const displayFps = currentFps > 0 ? currentFps : 60
    if (lastDrawCalls !== lastHudDrawCalls || displayFps !== lastHudFps) {
      lastHudDrawCalls = lastDrawCalls
      lastHudFps = displayFps
      hudPerfPill.textContent = `${lastDrawCalls} draws · ${displayFps} fps`
    }
    const speedKmh = Math.round(Math.abs(tmpTel.vehicle.speed) * 3.6)
    if (speedKmh !== lastHudSpeedKmh) {
      lastHudSpeedKmh = speedKmh
      hudSpeedNum.textContent = String(speedKmh)
    }
  }

  function sampleCanvasStats() {
    const gl = renderer.getContext()
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
    const grid = 24, px = new Uint8Array(4)
    let nonZero = 0, sum = 0, sumSq = 0, total = 0
    const colors = new Set<number>()
    for (let gy = 0; gy < grid; gy++) {
      const y = Math.floor(((gy + 0.5) / grid) * h)
      for (let gx = 0; gx < grid; gx++) {
        const x = Math.floor(((gx + 0.5) / grid) * w)
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        const r = px[0], g = px[1], b = px[2]
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if (r + g + b > 0) nonZero++
        sum += luma; sumSq += luma * luma
        colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
        total++
      }
    }
    const mean = sum / total
    return { nonZeroRatio: nonZero / total, variance: sumSq / total - mean * mean, uniqueSampleColors: colors.size }
  }

  window.__GAME_DEBUG__ = {
    ready: true,
    setPaused(next) { paused = next; if (!next) { lastFrameTime = performance.now(); simAccumMs = 0 } },
    setInput(bits) { forcedInputBits = bits },
    setTimeOfDay(hours) {
      sim.setTimeOfDay(hours)
      if (mode === 'host') {
        net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: hours })
        net.broadcastSnapshot(sim.writeSnapshotBytes())
      }
      renderFrame()
      return snapshotDebugTelemetry()
    },
    setQuality(tier) {
      if (isQualityTier(tier)) applyQualityTier(tier)
      renderFrame()
      return snapshotDebugTelemetry()
    },
    getQuality: () => quality,
    setRenderMode(nextMode) {
      env.pipeline.setRenderMode(nextMode)
      renderFrame()
      return snapshotDebugTelemetry()
    },
    setCalibrationRig(visible, x, y, z) {
      env.pipeline.setCalibrationRig(visible, x, y, z)
      renderFrame()
      return snapshotDebugTelemetry()
    },
    addPlayer(playerId) { sim.addPlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    removePlayer(playerId) { sim.removePlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    reset(seed = 42) {
      doHostOrSoloReset(seed)
      return snapshotDebugTelemetry()
    },
    stepTicks(bits, count, dtMs = 16) {
      for (let i = 0; i < count; i++) {
        sim.step(bits, dtMs)
        sim.readTelemetryInto(tmpTel)
        audio.updateFromTelemetry(tmpTel, mode === 'client')
      }
      renderFrame()
      return snapshotDebugTelemetry()
    },
    setCamera(pos, target) {
      manualCamera = true
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(target[0], target[1], target[2])
      renderFrame()
      return snapshotDebugTelemetry()
    },
    useChaseCamera() { manualCamera = false; renderFrame(); return snapshotDebugTelemetry() },
    getTelemetry: snapshotDebugTelemetry,
    getAudioTelemetry: () => audio.getTelemetry(),
    getPlayers: () => sim.readAllPlayers(),
    getNetStatus: () => net.getStatus(),
    sampleCanvasStats,
  }

  renderFrame()
  lastFrameTime = performance.now()
  simAccumMs = 0
  function loop(now: number): void {
    requestAnimationFrame(loop)
    const elapsedMs = Math.min(100, Math.max(0, now - lastFrameTime))
    lastFrameTime = now
    fpsFrames++
    if (now - lastFpsSampleTime >= 500) {
      currentFps = Math.round((fpsFrames * 1000) / (now - lastFpsSampleTime))
      fpsFrames = 0
      lastFpsSampleTime = now
    }
    if (!paused) {
      if (mode === 'solo') {
        simAccumMs += elapsedMs
        const inputBits = readInputBits()
        while (simAccumMs >= 16) {
          sim.step(inputBits, 16)
          simAccumMs -= 16
        }
      }
      renderFrame()
    }
  }
  requestAnimationFrame(loop)
}

boot().catch((err) => console.error('BloodGame boot failed:', err))
