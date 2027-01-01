import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { INSTANCE_STRIDE } from '../engine/abi'
import { P2PNet, type NetMode, type NetStatus, type SignalKind } from '../engine/net'
import { estimateTextureVramMB } from '../engine/pool'
import { createRenderPipeline, DEFAULT_BLOOM_THRESHOLD, type QualityTier } from '../engine/renderer-core'
import { buildDispatchTable, dispatchInstances, type AtmosphereState, type RenderSlice, type SliceContext } from '../engine/slice'
import { warmupGpuResources } from '../engine/warmup'
import { installVersionedUrlModifier, purgeBrowserCaches, resetClientStateIfUpdated, startUpdateWatcher, withBuildVersion } from '../engine/version'
import { SimBridge, type SimTelemetry } from '../engine/wasm'
import { BoulevardAudio } from '../slices/boulevard/audio'
import { createBoulevardSlice } from '../slices/boulevard/boulevard'
import { CharacterAudio } from '../slices/character/audio'
import { createCharacterSlice } from '../slices/character/character'
import { FoliageAudio } from '../slices/foliage/audio'
import { createFoliageSlice } from '../slices/foliage/foliage'
import { FuelAudio, WT_FUEL_CASH, WT_FUEL_WANTED } from '../slices/fuel/audio'
import { createFuelSlice } from '../slices/fuel/fuel'
import { InteractionAudio } from '../slices/interactions/audio'
import { createInteractionsSlice } from '../slices/interactions/interactions'
import { SandboxAudio } from '../slices/sandbox/audio'
import { createEnvironmentSlice } from '../slices/sandbox/environment'
import { createVehicleSlice } from '../slices/sandbox/vehicle'
import { createVfxSlice } from '../slices/sandbox/vfx'
import { SkylineAudio } from '../slices/skyline/audio'
import { createSkylineSlice } from '../slices/skyline/skyline'
import { TrafficAudio } from '../slices/traffic/audio'
import { createTrafficSlice } from '../slices/traffic/traffic'
import { SNAPSHOT_FLOATS, TELEMETRY_FLOATS } from '../slices/world-abi'
import { bindKeyboardControls, createWorkerTicker, installDebugApi, TIME_PRESETS, type DebugTelemetry } from './debug-api'
import { createHud, isQualityTier } from './hud'
import { createLoadingScreen } from './loading-screen'
import { bindLobbyUi } from './lobby'
import { ALLOWED_WORLD_EVENTS, createWorldEventBridge } from './world-events'

const QUALITY_STORAGE_KEY = 'bloodgame-quality'

export async function bootstrap(): Promise<void> {
  const loading = createLoadingScreen()
  let lastFailedUrl = ''
  try {
    resetClientStateIfUpdated()
    const params = new URLSearchParams(window.location.search)
    const rawMode = params.get('mode')
    const mode: NetMode = rawMode === 'host' || rawMode === 'client' ? rawMode : 'solo'
    const room = params.get('room') || 'default'
    const rawSignal = params.get('signal')
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    const signal: SignalKind = rawSignal === 'http' || rawSignal === 'ws' || rawSignal === 'broadcast'
      ? rawSignal
      : isLocalHost ? 'broadcast' : 'ws'
    const qParam = params.get('quality')
    const qSaved = (() => { try { return window.localStorage.getItem(QUALITY_STORAGE_KEY) } catch { return null } })()
    let quality: QualityTier = isQualityTier(qParam) ? qParam : isQualityTier(qSaved) ? qSaved : 'medium'

    const canvas = document.getElementById('scene') as HTMLCanvasElement | null
    if (!canvas) throw new Error('Missing #scene canvas element')

    const preserveBuffer = typeof navigator !== 'undefined' && Boolean(navigator.webdriver)
    // antialias: false because SMAAEffect handles anti-aliasing in renderer-core composer.
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: preserveBuffer })
    renderer.info.autoReset = false
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.AgXToneMapping
    renderer.toneMappingExposure = 0.96
    renderer.setSize(window.innerWidth, window.innerHeight, false)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 800)
    const pipeline = createRenderPipeline({ renderer, scene, camera, initialSunDir: new THREE.Vector3(0.76, 0.26, -0.58).normalize(), bloomThreshold: DEFAULT_BLOOM_THRESHOLD, bloomIntensity: 0.44 })

    const sliceCtx: SliceContext = { scene, camera, setupMaterial: pipeline.setupMaterial, maxAniso: renderer.capabilities.getMaxAnisotropy() }
    const loadManager = new THREE.LoadingManager()
    installVersionedUrlModifier(loadManager)
    loadManager.onError = (url) => { lastFailedUrl = url }
    loadManager.onProgress = (_url, loaded, total) => loading.setAssetProgress(loaded, Math.max(total, 44))
    const texLoader = new THREE.TextureLoader(loadManager)
    const gltfLoader = new GLTFLoader(loadManager)
    const discGeo = new THREE.PlaneGeometry(1, 1)
    discGeo.rotateX(-Math.PI / 2)
    loading.setProgress(0.10, 'STREAMING VICE COAST ASSETS...')

    const [sim, envSlice, vehicleSlice, characterSlice, interactionsSlice, boulevardSlice, fuelSlice, skylineSlice, trafficSlice, foliageSlice] = await Promise.all([
      SimBridge.load(withBuildVersion('./sim.wasm'), 42, { telemetryFloats: TELEMETRY_FLOATS, snapshotFloats: SNAPSHOT_FLOATS }),
      createEnvironmentSlice(sliceCtx, { renderer, updateSunDirection: pipeline.updateSunDirection, setNightMix: pipeline.setNightMix }, texLoader, loadManager),
      createVehicleSlice(sliceCtx, texLoader, gltfLoader, discGeo),
      createCharacterSlice(sliceCtx, gltfLoader),
      createInteractionsSlice(sliceCtx, gltfLoader),
      createBoulevardSlice(sliceCtx, texLoader, gltfLoader),
      createFuelSlice(sliceCtx, gltfLoader),
      createSkylineSlice(sliceCtx, texLoader, gltfLoader),
      createTrafficSlice(sliceCtx, gltfLoader),
      createFoliageSlice(sliceCtx, texLoader, gltfLoader),
    ])
  const vfxSlice = createVfxSlice(sliceCtx, discGeo)
  const slices: RenderSlice[] = [envSlice, vehicleSlice, characterSlice, interactionsSlice, boulevardSlice, fuelSlice, skylineSlice, trafficSlice, foliageSlice, vfxSlice]
  const dispatchTable = buildDispatchTable(slices)

  const trackedTextures = new Set<THREE.Texture>()
  for (const s of slices) for (const t of s.trackedTextures) trackedTextures.add(t)
  const baseTextureVramMB = estimateTextureVramMB(trackedTextures, envSlice.extraVramBytes)

  const audio = new SandboxAudio()
  const charAudio = new CharacterAudio()
  const interactionAudio = new InteractionAudio()
  const boulevardAudio = new BoulevardAudio()
  const fuelAudio = new FuelAudio()
  const skylineAudio = new SkylineAudio()
  const trafficAudio = new TrafficAudio()
  const foliageAudio = new FoliageAudio()
  const allAudios = [audio, charAudio, interactionAudio, boulevardAudio, fuelAudio, skylineAudio, trafficAudio, foliageAudio]
  const tmpTel: SimTelemetry = sim.readTelemetry()
  for (const a of allAudios) a.syncCounters(tmpTel)

  const tmpAtm: AtmosphereState = { timeOfDay: 17.6, headlightIntensity: 0, hlBoost: 3.0, tlBaseBoost: 1.6, tlBrakeBoost: 3.4 }
  const tmpNetStatus: NetStatus = {
    mode, room, signal, peerId: '', localPlayerId: 0, connected: false, peerCount: 0,
    iceState: 'n/a', dataChannelState: 'n/a', snapshotsSent: 0, snapshotsReceived: 0,
    inputsSent: 0, inputsReceived: 0, worldEventsSent: 0, worldEventsReceived: 0,
  }

  let paused = false, manualCamera = false
  let forcedInputBits: number | null = null
  let lastInstanceCount = 0, lastDrawCalls = 0, lastTriangles = 0
  let lastFpsSampleTime = performance.now(), fpsFrames = 0, currentFps = 0, fpsSampleSeq = 0
  let hostTickCounter = 0, firstSnapshotSynced = false, timePresetIdx = 1

  const applyQualityTier = (nextTier: QualityTier) => {
    quality = nextTier
    pipeline.applyQuality(quality)
    for (const s of slices) s.applyQuality?.(quality)
    pipeline.resize(window.innerWidth, window.innerHeight)
    hud.setQualityActive(quality)
    try { window.localStorage.setItem(QUALITY_STORAGE_KEY, quality) } catch { /* noop */ }
  }

  const unlockAudio = () => { for (const a of allAudios) a.unlock() }
  const unlockAndCycleTime = () => {
    if (mode === 'client') return
    unlockAudio()
    const nextH = TIME_PRESETS[timePresetIdx = (timePresetIdx + 1) % TIME_PRESETS.length]
    sim.setTimeOfDay(nextH)
    if (mode === 'host') { net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: nextH }); net.broadcastSnapshot(sim.writeSnapshotBytes()) }
    renderFrame()
  }

  const doHostOrSoloReset = (seed = 42) => {
    manualCamera = false
    sim.reset(seed)
    sim.readTelemetryInto(tmpTel)
    eventBridge.syncFromTelemetry(tmpTel)
    if (mode === 'host') { net.broadcastWorldEvent({ type: 'reset', seq: tmpTel.sfx.resetSeq }); net.broadcastSnapshot(sim.writeSnapshotBytes()) }
    renderFrame()
  }

  const toggleMute = () => {
    unlockAudio()
    const next = !audio.isMuted()
    for (const a of allAudios) a.setMuted(next)
    hud.setMutedDisplay(next)
  }
  const hud = createHud({ onCycleTime: unlockAndCycleTime, onToggleMute: toggleMute, onSelectQuality: (tier) => { applyQualityTier(tier); renderFrame() } })
  bindLobbyUi(mode, room)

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
        for (const a of allAudios) a.syncCounters(tmpTel)
      }
    },
    onWorldEvent: (ev) => eventBridge.handleRemote(ev, sim),
  }, { allowedEvents: ALLOWED_WORLD_EVENTS })
  const eventBridge = createWorldEventBridge(net, audio, charAudio, interactionAudio, boulevardAudio, fuelAudio, skylineAudio, trafficAudio, foliageAudio)

  const snapshotDebugTelemetry = (): DebugTelemetry => ({
    ...sim.readTelemetry(), quality, renderMode: pipeline.getRenderMode(),
    instanceCount: lastInstanceCount, drawCalls: lastDrawCalls, triangles: lastTriangles,
    textureVramMB: Number((baseTextureVramMB + pipeline.getExtraVramBytes() / (1024 * 1024)).toFixed(2)),
  })

  function renderFrame(): void {
    sim.readTelemetryInto(tmpTel)
    envSlice.applyAtmosphere(tmpTel.world.timeOfDay, tmpTel.fx.headlightIntensity, tmpAtm)
    if (!manualCamera) {
      if (camera.fov !== tmpTel.fx.camFov) { camera.fov = tmpTel.fx.camFov; camera.updateProjectionMatrix() }
      camera.position.set(tmpTel.camera.pos[0], tmpTel.camera.pos[1], tmpTel.camera.pos[2])
      camera.lookAt(tmpTel.camera.target[0], tmpTel.camera.target[1], tmpTel.camera.target[2])
    }
    const { count, data } = sim.readInstances()
    for (let i = 0; i < slices.length; i++) slices[i].beginFrame?.(tmpAtm, tmpTel)
    dispatchInstances(data, count, INSTANCE_STRIDE, dispatchTable, envSlice.boxFallbackHandler)
    for (let i = 0; i < slices.length; i++) slices[i].endFrame?.()
    camera.updateMatrixWorld()
    foliageAudio.setListener(camera.position.x, camera.position.z, camera.matrixWorld.elements[0], camera.matrixWorld.elements[2])
    skylineAudio.setListener(camera.position.x, camera.position.z, camera.matrixWorld.elements[0], camera.matrixWorld.elements[2])
    for (const a of allAudios) a.updateFromTelemetry(tmpTel, mode === 'client')
    renderer.info.reset()
    pipeline.render()
    lastInstanceCount = count; lastDrawCalls = renderer.info.render.calls; lastTriangles = renderer.info.render.triangles
    const wt = tmpTel.worldTelemetry
    hud.update(mode, net.fillStatus(tmpNetStatus), tmpTel.world.timeOfDay, sim.readActivePlayerCount(), lastDrawCalls, currentFps, tmpTel.vehicle.speed, fpsSampleSeq, {
      mode: Math.round(wt?.[0] ?? 0), stamina: wt?.[2] ?? 1, nearVehicle: (wt?.[3] ?? 0) > 0.5, crouching: (wt?.[5] ?? 0) > 0.5,
    }, {
      equippedWeapon: Math.round(wt?.[12] ?? 0),
      ownedMask: Math.round(wt?.[13] ?? 3),
      ammoInMag: Math.round(wt?.[14] ?? 0),
      ammoReserve: Math.round(wt?.[15] ?? 0),
      reloadProgress: wt?.[16] ?? 0,
      promptKind: Math.round(wt?.[17] ?? 0),
      crackProgress: wt?.[18] ?? 0,
      cash: Math.round(wt?.[WT_FUEL_CASH] ?? 0),
      wanted: Math.round(wt?.[WT_FUEL_WANTED] ?? 0),
    })
  }

  const keyboard = bindKeyboardControls({ mode, onUnlockAudio: unlockAudio, onReset: () => doHostOrSoloReset(42), onCycleTime: unlockAndCycleTime, onToggleMute: toggleMute })
  const readInputBits = () => forcedInputBits ?? keyboard.readInputBits()
  const onResize = () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); pipeline.resize(window.innerWidth, window.innerHeight); renderFrame() }
  window.addEventListener('resize', onResize)
  applyQualityTier(quality)

  const stopTicker = mode === 'host'
    ? createWorkerTicker(16, () => {
      if (paused) return
      sim.setPlayerInput(0, readInputBits()); sim.stepWorld(16); sim.readTelemetryInto(tmpTel)
      eventBridge.drainHost(tmpTel)
      if (++hostTickCounter % 2 === 0) net.broadcastSnapshot(sim.writeSnapshotBytes())
    })
    : mode === 'client' ? createWorkerTicker(33, () => { if (!paused) net.sendInput(readInputBits()) }) : null

  const stopUpdateWatcher = startUpdateWatcher(() => {
    void purgeBrowserCaches().finally(() => window.location.reload())
  })
  window.addEventListener('beforeunload', () => {
    stopUpdateWatcher(); stopTicker?.(); keyboard.dispose(); window.removeEventListener('resize', onResize)
    for (const s of slices) s.dispose()
    discGeo.dispose(); pipeline.dispose(); renderer.dispose(); for (const a of allAudios) a.dispose(); net.dispose(); sim.dispose()
  })

  let lastFrameTime = performance.now(), simAccumMs = 0
  await warmupGpuResources({
    renderer, scene, camera, render: pipeline.render, textures: trackedTextures,
    onProgress: (p, label) => loading.setWarmupProgress(p, label),
  })
  renderFrame()
  await loading.dismiss()
  installDebugApi({
    mode, renderer, camera, sim, net, audio, pipeline, tmpTel,
    getCharacterAudioTelemetry: () => charAudio.getTelemetry().firedCounts,
    getInteractionAudioTelemetry: () => interactionAudio.getTelemetry().firedCounts,
    getBoulevardAudioTelemetry: () => boulevardAudio.getTelemetry().firedCounts,
    getFuelAudioTelemetry: () => fuelAudio.getTelemetry().firedCounts,
    getSkylineAudioTelemetry: () => { const st = skylineAudio.getTelemetry(); return { ...st.firedCounts, lastPan: st.lastPan, lastDistGain: st.lastDistGain, jukeLoopActive: st.jukeLoopActive, jukeLoopSteps: st.jukeLoopSteps } },
    getTrafficAudioTelemetry: () => trafficAudio.getTelemetry().firedCounts,
    getFoliageAudioTelemetry: () => { const ft = foliageAudio.getTelemetry(); return { ...ft.firedCounts, lastPan: ft.lastPan, lastDistGain: ft.lastDistGain } },
    onStepTelemetry: (t) => { camera.updateMatrixWorld(); foliageAudio.setListener(camera.position.x, camera.position.z, camera.matrixWorld.elements[0], camera.matrixWorld.elements[2]); skylineAudio.setListener(camera.position.x, camera.position.z, camera.matrixWorld.elements[0], camera.matrixWorld.elements[2]); for (let i = 1; i < allAudios.length; i++) allAudios[i].updateFromTelemetry(t, mode === 'client') },
    getQuality: () => quality, applyQuality: applyQualityTier,
    setPaused: (next) => { paused = next; if (!next) { lastFrameTime = performance.now(); simAccumMs = 0 } },
    setForcedInput: (bits) => { forcedInputBits = bits }, setManualCamera: (manual) => { manualCamera = manual },
    doReset: doHostOrSoloReset, renderFrame, snapshotTelemetry: snapshotDebugTelemetry,
  })
  lastFrameTime = performance.now(); lastFpsSampleTime = lastFrameTime; fpsFrames = 0; simAccumMs = 0
  function loop(now: number): void {
    requestAnimationFrame(loop)
    const elapsedMs = Math.min(100, Math.max(0, now - lastFrameTime))
    lastFrameTime = now
    if (++fpsFrames && now - lastFpsSampleTime >= 500) {
      currentFps = Math.round((fpsFrames * 1000) / (now - lastFpsSampleTime))
      fpsSampleSeq++; fpsFrames = 0; lastFpsSampleTime = now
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
  } catch (err) {
    loading.showError(err, lastFailedUrl)
    throw err
  }
}
