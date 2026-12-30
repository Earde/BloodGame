import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  INPUT_BRAKE, INPUT_LEFT, INPUT_RIGHT, INPUT_THROTTLE, INSTANCE_STRIDE,
} from '../engine/abi'
import { sampleCanvasStats } from '../engine/canvas-stats'
import { P2PNet, type NetMode, type NetStatus, type SignalKind } from '../engine/net'
import { estimateTextureVramMB } from '../engine/pool'
import { createRenderPipeline, type QualityTier } from '../engine/renderer-core'
import {
  buildDispatchTable, dispatchInstances,
  type AtmosphereState, type RenderSlice, type SliceContext,
} from '../engine/slice'
import { SimBridge, type SimTelemetry } from '../engine/wasm'
import { SandboxAudio } from '../slices/sandbox/audio'
import { createEnvironmentSlice } from '../slices/sandbox/environment'
import { createVehicleSlice } from '../slices/sandbox/vehicle'
import { createVfxSlice } from '../slices/sandbox/vfx'
import { SNAPSHOT_FLOATS, TELEMETRY_FLOATS } from '../slices/world-abi'
import { createWorkerTicker, type DebugTelemetry } from './debug-api'
import { createHud, isQualityTier } from './hud'

const QUALITY_STORAGE_KEY = 'bloodgame-quality'
const TIME_PRESETS = [13.0, 17.6, 18.6, 21.5]

export async function bootstrap(): Promise<void> {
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

  // antialias: false because SMAAEffect handles anti-aliasing in renderer-core composer.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.info.autoReset = false
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.96
  renderer.setSize(window.innerWidth, window.innerHeight, false)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 800)
  const pipeline = createRenderPipeline({
    renderer,
    scene,
    camera,
    initialSunDir: new THREE.Vector3(0.76, 0.26, -0.58).normalize(),
    bloomThreshold: 1.55,
    bloomIntensity: 0.44,
  })

  const sliceCtx: SliceContext = {
    scene,
    camera,
    setupMaterial: pipeline.setupMaterial,
    maxAniso: renderer.capabilities.getMaxAnisotropy(),
  }
  const texLoader = new THREE.TextureLoader()
  const gltfLoader = new GLTFLoader()
  const discGeo = new THREE.PlaneGeometry(1, 1)
  discGeo.rotateX(-Math.PI / 2)

  const [sim, envSlice, vehicleSlice] = await Promise.all([
    SimBridge.load('./sim.wasm', 42, { telemetryFloats: TELEMETRY_FLOATS, snapshotFloats: SNAPSHOT_FLOATS }),
    createEnvironmentSlice(sliceCtx, { renderer, updateSunDirection: pipeline.updateSunDirection, setNightMix: pipeline.setNightMix }, texLoader),
    createVehicleSlice(sliceCtx, texLoader, gltfLoader, discGeo),
  ])
  const vfxSlice = createVfxSlice(sliceCtx, discGeo)
  const slices: RenderSlice[] = [envSlice, vehicleSlice, vfxSlice]
  const dispatchTable = buildDispatchTable(slices)

  const trackedTextures = new Set<THREE.Texture>()
  for (const s of slices) for (const t of s.trackedTextures) trackedTextures.add(t)
  const baseTextureVramMB = estimateTextureVramMB(trackedTextures, envSlice.extraVramBytes)

  const audio = new SandboxAudio()
  const tmpTel: SimTelemetry = sim.readTelemetry()
  audio.syncCounters(tmpTel)

  const tmpAtm: AtmosphereState = { timeOfDay: 17.6, headlightIntensity: 0, hlBoost: 3.0, tlBaseBoost: 1.6, tlBrakeBoost: 3.4 }
  const tmpNetStatus: NetStatus = {
    mode, room, signal, peerId: '', localPlayerId: 0, connected: false, peerCount: 0,
    iceState: 'n/a', dataChannelState: 'n/a', snapshotsSent: 0, snapshotsReceived: 0,
    inputsSent: 0, inputsReceived: 0, worldEventsSent: 0, worldEventsReceived: 0,
  }

  let paused = false, manualCamera = false
  let forcedInputBits: number | null = null
  let lastInstanceCount = 0, lastDrawCalls = 0, lastTriangles = 0
  let lastFpsSampleTime = performance.now(), fpsFrames = 0, currentFps = 0
  let hostTickCounter = 0, lastWallBumpSeqSent = 0, lastResetSeqSent = 0
  let firstSnapshotSynced = false, timePresetIdx = 1
  const pressedKeys = new Set<string>()

  const applyQualityTier = (nextTier: QualityTier) => {
    quality = nextTier
    pipeline.applyQuality(quality)
    for (const s of slices) s.applyQuality?.(quality)
    pipeline.resize(window.innerWidth, window.innerHeight)
    hud.setQualityActive(quality)
    try { window.localStorage.setItem(QUALITY_STORAGE_KEY, quality) } catch { /* noop */ }
  }

  const resetEventTrackers = () => {
    sim.readTelemetryInto(tmpTel)
    lastWallBumpSeqSent = tmpTel.sfx.wallBumpSeq
    lastResetSeqSent = tmpTel.sfx.resetSeq
  }

  const drainHostWorldEvents = () => {
    const s = tmpTel.sfx
    while (lastWallBumpSeqSent < s.wallBumpSeq) net.broadcastWorldEvent({ type: 'wall_bump', seq: ++lastWallBumpSeqSent })
    while (lastResetSeqSent < s.resetSeq) net.broadcastWorldEvent({ type: 'reset', seq: ++lastResetSeqSent })
  }

  const unlockAndCycleTime = () => {
    if (mode === 'client') return
    audio.unlock()
    timePresetIdx = (timePresetIdx + 1) % TIME_PRESETS.length
    const nextH = TIME_PRESETS[timePresetIdx]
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
    hud.setMutedDisplay(next)
  }

  const hud = createHud({
    onCycleTime: unlockAndCycleTime,
    onToggleMute: toggleMute,
    onSelectQuality: (tier) => { applyQualityTier(tier); renderFrame() },
  })

  const net = new P2PNet(mode, room, signal, {
    onAssignedPlayer: (playerId) => sim.setLocalPlayer(playerId),
    onPeerJoin: (playerId) => { sim.addPlayer(playerId); net.broadcastSnapshot(sim.writeSnapshotBytes()) },
    onPeerLeave: (playerId) => { sim.removePlayer(playerId); net.broadcastSnapshot(sim.writeSnapshotBytes()) },
    onPeerInput: (playerId, inputBits) => sim.setPlayerInput(playerId, inputBits),
    onSnapshot: (floats) => {
      sim.applySnapshot(floats)
      if (!firstSnapshotSynced) {
        firstSnapshotSynced = true
        sim.readTelemetryInto(tmpTel)
        audio.syncCounters(tmpTel)
      }
    },
    onWorldEvent: (ev) => {
      if (ev.type === 'wall_bump') audio.recordRemoteEvent('wall_bump')
      else if (ev.type === 'reset') audio.recordRemoteEvent('reset')
      else if (ev.type === 'time_changed') sim.setTimeOfDay(ev.timeOfDay)
    },
  })

  const readInputBits = (): number => {
    if (forcedInputBits !== null) return forcedInputBits
    let bits = 0
    if (pressedKeys.has('w') || pressedKeys.has('arrowup')) bits |= INPUT_THROTTLE
    if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) bits |= INPUT_BRAKE
    if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) bits |= INPUT_LEFT
    if (pressedKeys.has('d') || pressedKeys.has('arrowright')) bits |= INPUT_RIGHT
    return bits
  }

  const snapshotDebugTelemetry = (): DebugTelemetry => ({
    ...sim.readTelemetry(),
    quality,
    renderMode: pipeline.getRenderMode(),
    instanceCount: lastInstanceCount,
    drawCalls: lastDrawCalls,
    triangles: lastTriangles,
    textureVramMB: Number((baseTextureVramMB + pipeline.getExtraVramBytes() / (1024 * 1024)).toFixed(2)),
  })

  function renderFrame(): void {
    sim.readTelemetryInto(tmpTel)
    envSlice.applyAtmosphere(tmpTel.world.timeOfDay, tmpTel.fx.headlightIntensity, tmpAtm)
    if (!manualCamera) {
      if (camera.fov !== tmpTel.fx.camFov) { camera.fov = tmpTel.fx.camFov; camera.updateProjectionMatrix() }
      camera.position.set(tmpTel.camera.pos[0], tmpTel.camera.pos[1], tmpTel.camera.pos[2])
      camera.lookAt(tmpTel.camera.target[0], tmpTel.camera.target[1], tmpTel.camera.target[2])
    } else if (camera.fov !== 56) {
      camera.fov = 56
      camera.updateProjectionMatrix()
    }

    const { count, data } = sim.readInstances()
    for (let i = 0; i < slices.length; i++) slices[i].beginFrame?.(tmpAtm, tmpTel)
    dispatchInstances(data, count, INSTANCE_STRIDE, dispatchTable, envSlice.boxFallbackHandler)
    for (let i = 0; i < slices.length; i++) slices[i].endFrame?.()

    const activePlayers = sim.readActivePlayerCount()
    const netStatus = net.fillStatus(tmpNetStatus)
    audio.updateFromTelemetry(tmpTel, mode === 'client')

    renderer.info.reset()
    pipeline.render()
    lastInstanceCount = count
    lastDrawCalls = renderer.info.render.calls
    lastTriangles = renderer.info.render.triangles
    hud.update(mode, netStatus, tmpTel.world.timeOfDay, activePlayers, lastDrawCalls, currentFps, tmpTel.vehicle.speed)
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
    pipeline.resize(window.innerWidth, window.innerHeight)
    renderFrame()
  })

  applyQualityTier(quality)

  const stopTicker = mode === 'host'
    ? createWorkerTicker(16, () => {
      if (paused) return
      sim.setPlayerInput(0, readInputBits())
      sim.stepWorld(16)
      sim.readTelemetryInto(tmpTel)
      drainHostWorldEvents()
      if (++hostTickCounter % 2 === 0) net.broadcastSnapshot(sim.writeSnapshotBytes())
    })
    : mode === 'client'
      ? createWorkerTicker(33, () => { if (!paused) net.sendInput(readInputBits()) })
      : null

  window.addEventListener('beforeunload', () => {
    stopTicker?.()
    for (const s of slices) s.dispose()
    discGeo.dispose()
    pipeline.dispose()
    renderer.dispose()
    audio.dispose()
    net.dispose()
    sim.dispose()
  })

  let lastFrameTime = performance.now(), simAccumMs = 0

  window.__GAME_DEBUG__ = {
    ready: true,
    setPaused(next) { paused = next; if (!next) { lastFrameTime = performance.now(); simAccumMs = 0 } },
    setInput(bits) { forcedInputBits = bits },
    setTimeOfDay(hours) {
      sim.setTimeOfDay(hours)
      if (mode === 'host') { net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: hours }); net.broadcastSnapshot(sim.writeSnapshotBytes()) }
      renderFrame()
      return snapshotDebugTelemetry()
    },
    setQuality(tier) { if (isQualityTier(tier)) applyQualityTier(tier); renderFrame(); return snapshotDebugTelemetry() },
    getQuality: () => quality,
    setRenderMode(nextMode) { pipeline.setRenderMode(nextMode); renderFrame(); return snapshotDebugTelemetry() },
    setCalibrationRig(visible, x, y, z) { pipeline.setCalibrationRig(visible, x, y, z); renderFrame(); return snapshotDebugTelemetry() },
    addPlayer(playerId) { sim.addPlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    removePlayer(playerId) { sim.removePlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    reset(seed = 42) { doHostOrSoloReset(seed); return snapshotDebugTelemetry() },
    stepTicks(bits, count, dtMs = 16) {
      for (let i = 0; i < count; i++) { sim.step(bits, dtMs); sim.readTelemetryInto(tmpTel); audio.updateFromTelemetry(tmpTel, mode === 'client') }
      renderFrame()
      return snapshotDebugTelemetry()
    },
    setCamera(pos, target) { manualCamera = true; camera.position.set(pos[0], pos[1], pos[2]); camera.lookAt(target[0], target[1], target[2]); renderFrame(); return snapshotDebugTelemetry() },
    useChaseCamera() { manualCamera = false; renderFrame(); return snapshotDebugTelemetry() },
    getTelemetry: snapshotDebugTelemetry,
    getAudioTelemetry: () => audio.getTelemetry(),
    getPlayers: () => sim.readAllPlayers(),
    getNetStatus: () => net.getStatus(),
    sampleCanvasStats: () => sampleCanvasStats(renderer),
  }

  renderFrame()
  lastFrameTime = performance.now()
  simAccumMs = 0
  function loop(now: number): void {
    requestAnimationFrame(loop)
    const elapsedMs = Math.min(100, Math.max(0, now - lastFrameTime))
    lastFrameTime = now
    if (++fpsFrames && now - lastFpsSampleTime >= 500) {
      currentFps = Math.round((fpsFrames * 1000) / (now - lastFpsSampleTime))
      fpsFrames = 0
      lastFpsSampleTime = now
    }
    if (!paused) {
      if (mode === 'solo') {
        simAccumMs += elapsedMs
        const inputBits = readInputBits()
        while (simAccumMs >= 16) { sim.step(inputBits, 16); simAccumMs -= 16 }
      }
      renderFrame()
    }
  }
  requestAnimationFrame(loop)
}
