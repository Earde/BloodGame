import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing'
import { AudioEngine, type AudioTelemetry } from './audio'
import { createEnvironment, type QualityTier } from './environment'
import { P2PNet, type NetMode, type NetStatus, type SignalKind } from './net'
import { createVfx } from './vfx'
import {
  FLAG_BRAKING,
  FLAG_EMISSIVE,
  INPUT_BRAKE,
  INPUT_FIRE,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_THROTTLE,
  INSTANCE_STRIDE,
  MESH_BENCH,
  MESH_CAR,
  MESH_CLIFF,
  MESH_GRASS,
  MESH_HYDRANT,
  MESH_LAMP_BULB,
  MESH_LAMP_POLE,
  MESH_LAMP_POOL,
  MESH_OCEAN,
  MESH_PALM,
  MESH_PUDDLE,
  MESH_ROAD,
  MESH_ROCK,
  MESH_SAND,
  MESH_SHRUB,
  MESH_SIDEWALK,
  MESH_SKID,
  MESH_SMOKE,
  MESH_SPARK,
  MESH_TRACER,
  MESH_WATER,
  NUM_BENCHES,
  NUM_HYDRANTS,
  SimBridge,
  type PlayerState,
  type SimTelemetry,
} from './wasm'

const QUALITY_STORAGE_KEY = 'bloodgame-quality'

// Shared pool-capacity constants (single source of truth for makePool & guard).
const CAP_BOX = 128
const CAP_CAR = 32
const CAP_LAMP = 16
const CAP_LAMP_POOL = 32
const CAP_HYDRANT = 16
const CAP_BENCH = 16
const CAP_PALM = 64
const CAP_SHRUB = 32
const CAP_ROCK = 32
const CAP_CLIFF = 8
const CAP_ROAD = 8
const CAP_SIDEWALK = 16
const CAP_SAND = 8
const CAP_GRASS = 4
const CAP_OCEAN = 4
const CAP_SPARK = 48
const CAP_WATER = 48
const CAP_SMOKE = 48
const CAP_SKID = 64
const CAP_TRACER = 8

interface DebugTelemetry extends SimTelemetry {
  quality: QualityTier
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

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  const m = mat as unknown as Record<string, unknown>
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
    const v = m[key]
    if (v instanceof THREE.Texture) out.add(v)
  }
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
  const hudLamps = document.getElementById('hud-lamps')!
  const hudHydrants = document.getElementById('hud-hydrants')!
  const hudBenches = document.getElementById('hud-benches')!
  const hudPlayers = document.getElementById('hud-players')!
  const hudPerfPill = document.getElementById('perf-pill')!
  const hudSpeedNum = document.getElementById('hud-speed-num')!
  const reticleEl = document.getElementById('reticle')!
  const btnTime = document.getElementById('btn-time') as HTMLButtonElement
  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement
  const qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#quality-bar button[data-quality]'))

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.info.autoReset = false
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.88
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  const maxAniso = renderer.capabilities.getMaxAnisotropy()

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 800)

  const texLoader = new THREE.TextureLoader()
  const gltfLoader = new GLTFLoader()

  const [
    sim,
    env,
    ferrariAoTex,
    carGltf,
    lampGltf,
    hydrantGltf,
    palmGltf,
    shrubGltf,
    benchGltf,
    rockGltf,
    cliffGltf,
  ] = await Promise.all([
    SimBridge.load('./sim.wasm', 42),
    createEnvironment(renderer, scene, maxAniso),
    texLoader.loadAsync('./assets/textures/ferrari_ao.png'),
    gltfLoader.loadAsync('./assets/sports_car.glb'),
    gltfLoader.loadAsync('./assets/street_lamp.glb'),
    gltfLoader.loadAsync('./assets/fire_hydrant.glb'),
    gltfLoader.loadAsync('./assets/palm_tree.glb'),
    gltfLoader.loadAsync('./assets/coastal_shrub.glb'),
    gltfLoader.loadAsync('./assets/coastal_bench.glb'),
    gltfLoader.loadAsync('./assets/coast_rock.glb'),
    gltfLoader.loadAsync('./assets/coastal_cliff.glb'),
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
    lampPool: CAP_LAMP_POOL,
    hydrant: CAP_HYDRANT,
    spark: CAP_SPARK,
    water: CAP_WATER,
    smoke: CAP_SMOKE,
    skid: CAP_SKID,
    tracer: CAP_TRACER,
  }, unitBoxGeo, discGeo)
  for (const t of vfx.trackedTextures) trackedTextures.add(t)

  const boxMatteMat = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0.02, envMapIntensity: 0.18 })
  const boxEmissiveMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })

  const boxMattePool = makePool(unitBoxGeo, boxMatteMat, true, true, CAP_BOX)
  const boxEmissivePool = makePool(unitBoxGeo, boxEmissiveMat, false, false, CAP_BOX)
  const roadPool = makePool(unitBoxGeo, env.roadMat, false, true, CAP_ROAD)
  const sidewalkPool = makePool(unitBoxGeo, env.sidewalkMat, true, true, CAP_SIDEWALK)
  const sandPool = makePool(unitBoxGeo, env.sandMat, false, true, CAP_SAND)
  const grassPool = makePool(unitBoxGeo, env.grassMat, false, true, CAP_GRASS)
  const oceanPool = makePool(unitBoxGeo, env.oceanMat, false, false, CAP_OCEAN)

  // Ferrari 458 Spider instanced pools.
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
  const carShadowProxyPool = makePool(env.carShadowProxyGeo, env.carShadowProxyMat, false, false, CAP_CAR)

  const loadSingleMeshPool = (sceneRoot: THREE.Object3D, castShadow: boolean, cap: number, doubleSide = false) => {
    sceneRoot.updateMatrixWorld(true)
    const pools: THREE.InstancedMesh[] = []
    sceneRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const geo = obj.geometry.clone()
        geo.applyMatrix4(obj.matrixWorld)
        const mat = (Array.isArray(obj.material) ? obj.material[0] : obj.material).clone() as THREE.MeshStandardMaterial
        if (doubleSide) mat.side = THREE.DoubleSide
        collectMaterialTextures(mat, trackedTextures)
        pools.push(makePool(geo, mat, castShadow, true, cap))
      }
    })
    return pools
  }

  // Streetlamps (split pole/bulb).
  lampGltf.scene.updateMatrixWorld(true)
  let lampPoleGeo: THREE.BufferGeometry | null = null
  let lampPoleMat: THREE.Material | null = null
  let lampBulbGeo: THREE.BufferGeometry | null = null
  lampGltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry.clone()
      geo.applyMatrix4(obj.matrixWorld)
      if (obj.name.startsWith('lamp_pole')) {
        lampPoleGeo = geo
        lampPoleMat = (Array.isArray(obj.material) ? obj.material[0] : obj.material).clone()
      } else if (obj.name.startsWith('lamp_bulb')) {
        lampBulbGeo = geo
      }
    }
  })
  if (!lampPoleGeo || !lampPoleMat || !lampBulbGeo) throw new Error('street_lamp.glb missing lamp_pole/lamp_bulb')
  collectMaterialTextures(lampPoleMat, trackedTextures)
  const lampPolePool = makePool(lampPoleGeo, lampPoleMat, true, true, CAP_LAMP)
  const lampBulbPool = makePool(lampBulbGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), false, false, CAP_LAMP)

  // Bark-textured swaying palms.
  palmGltf.scene.updateMatrixWorld(true)
  const palmPools: THREE.InstancedMesh[] = []
  palmGltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry.clone()
      geo.applyMatrix4(obj.matrixWorld)
      const mat = (Array.isArray(obj.material) ? obj.material[0] : obj.material).clone() as THREE.MeshStandardMaterial
      collectMaterialTextures(mat, trackedTextures)
      mat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
        shader.uniforms.uWindTime = env.windTimeUniform
        shader.vertexShader = 'uniform float uWindTime;\n' + shader.vertexShader
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float hMask = smoothstep(2.0, 9.2, position.y);
          transformed.x += sin(uWindTime * 1.45 + instanceMatrix[3][2] * 0.23) * 0.14 * hMask;
          transformed.z += cos(uWindTime * 1.1 + instanceMatrix[3][0] * 0.19) * 0.09 * hMask;`,
        )
      }
      palmPools.push(makePool(geo, mat, true, true, CAP_PALM))
    }
  })

  const hydrantPools = loadSingleMeshPool(hydrantGltf.scene, true, CAP_HYDRANT)
  const shrubPools = loadSingleMeshPool(shrubGltf.scene, false, CAP_SHRUB)
  const benchPools = loadSingleMeshPool(benchGltf.scene, true, CAP_BENCH)
  const rockPools = loadSingleMeshPool(rockGltf.scene, false, CAP_ROCK)
  const cliffPools = loadSingleMeshPool(cliffGltf.scene, false, CAP_CLIFF, true)

  // Free raw GLTF source geometries & materials (we cloned them into pools).
  disposeGltfScene(carGltf.scene)
  disposeGltfScene(lampGltf.scene)
  disposeGltfScene(hydrantGltf.scene)
  disposeGltfScene(palmGltf.scene)
  disposeGltfScene(shrubGltf.scene)
  disposeGltfScene(benchGltf.scene)
  disposeGltfScene(rockGltf.scene)
  disposeGltfScene(cliffGltf.scene)

  const baseTextureVramMB = estimateTextureVramMB(trackedTextures, env.extraVramBytes)

  const ownedPools: THREE.InstancedMesh[] = [
    boxMattePool, boxEmissivePool, roadPool, sidewalkPool, sandPool, grassPool, oceanPool,
    carBodyPool, carGlassPool, carTiresPool, carRimsPool, carTrimPool, carHeadlightPool, carTaillightPool,
    carShadowProxyPool,
    lampPolePool, lampBulbPool,
    ...palmPools, ...hydrantPools, ...shrubPools, ...benchPools, ...rockPools, ...cliffPools,
  ]
  const allPools: THREE.InstancedMesh[] = [...ownedPools, ...vfx.allPools]

  let composer: EffectComposer | null = null
  let currentTlBase = 2.6
  let currentTlBrake = 6.5

  function rebuildPipeline(): void {
    composer?.dispose()
    composer = null
    if (env.sun.shadow.map) { env.sun.shadow.map.dispose(); env.sun.shadow.map = null }

    env.applyQuality(quality)

    if (quality === 'low') {
      renderer.setPixelRatio(1.0)
      renderer.shadowMap.enabled = false
      env.sun.castShadow = false
      carBodyPool.castShadow = false
      carGlassPool.castShadow = false
      carTiresPool.castShadow = false
      carShadowProxyPool.castShadow = false
      lampPolePool.castShadow = false
      for (const p of palmPools) p.castShadow = false
      for (const p of hydrantPools) p.castShadow = false
      for (const p of benchPools) p.castShadow = false
    } else if (quality === 'medium') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFShadowMap
      env.sun.castShadow = true
      env.sun.shadow.mapSize.set(1024, 1024)
      // Use lightweight chassis shadow proxy on `medium` so 3+ cars stay well under 350k tris!
      carBodyPool.castShadow = false
      carGlassPool.castShadow = false
      carTiresPool.castShadow = false
      carShadowProxyPool.castShadow = true
      lampPolePool.castShadow = false
      for (const p of palmPools) p.castShadow = false
      for (const p of hydrantPools) p.castShadow = false
      for (const p of benchPools) p.castShadow = false
      composer = new EffectComposer(renderer, { multisampling: 0 })
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(new EffectPass(camera,
        new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.55, intensity: 0.44 }),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
      ))
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0))
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFSoftShadowMap
      env.sun.castShadow = true
      env.sun.shadow.mapSize.set(2048, 2048)
      carBodyPool.castShadow = true
      carGlassPool.castShadow = true
      carTiresPool.castShadow = true
      carShadowProxyPool.castShadow = false
      lampPolePool.castShadow = true
      for (const p of palmPools) p.castShadow = true
      for (const p of hydrantPools) p.castShadow = true
      for (const p of benchPools) p.castShadow = true
      composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 })
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(new EffectPass(camera,
        new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.55, intensity: 0.48 }),
        new VignetteEffect({ offset: 0.34, darkness: 0.30 }),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
      ))
    }
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    composer?.setSize(window.innerWidth, window.innerHeight)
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

  // Distinct per-event Host trackers (zero inference / zero dropped simultaneous events!).
  let lastShotSeqSent = 0
  let lastCrashSeqSent = 0
  let lastSparkSeqSent = 0
  let lastLampDamageSeqSent = 0
  let lastLampBreakSeqSent = 0
  let lastLampRepairSeqSent = 0
  let lastHydrantBurstSeqSent = 0
  let lastHydrantRepairSeqSent = 0
  let lastBenchBreakSeqSent = 0
  let lastBenchRepairSeqSent = 0
  let lastCurbScrapeSeqSent = 0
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
    lastShotSeqSent = tmpTel.sfx.shotSeq
    lastCrashSeqSent = tmpTel.sfx.crashSeq
    lastSparkSeqSent = tmpTel.sfx.sparkSeq
    lastLampDamageSeqSent = tmpTel.sfx.lampDamageSeq
    lastLampBreakSeqSent = tmpTel.sfx.lampBreakSeq
    lastLampRepairSeqSent = tmpTel.sfx.repairSeq
    lastHydrantBurstSeqSent = tmpTel.sfx.waterSeq
    lastHydrantRepairSeqSent = tmpTel.sfx.hydrantRepairSeq
    lastBenchBreakSeqSent = tmpTel.sfx.benchBreakSeq
    lastBenchRepairSeqSent = tmpTel.sfx.benchRepairSeq
    lastCurbScrapeSeqSent = tmpTel.sfx.curbScrapeSeq
  }

  const drainHostWorldEvents = () => {
    const s = tmpTel.sfx
    while (lastShotSeqSent < s.shotSeq) { lastShotSeqSent++; net.broadcastWorldEvent({ type: 'shot_fired', seq: lastShotSeqSent }) }
    while (lastCrashSeqSent < s.crashSeq) { lastCrashSeqSent++; net.broadcastWorldEvent({ type: 'crash_hit', seq: lastCrashSeqSent }) }
    while (lastSparkSeqSent < s.sparkSeq) { lastSparkSeqSent++; net.broadcastWorldEvent({ type: 'spark', seq: lastSparkSeqSent }) }
    while (lastLampDamageSeqSent < s.lampDamageSeq) { lastLampDamageSeqSent++; net.broadcastWorldEvent({ type: 'lamp_damaged', seq: lastLampDamageSeqSent }) }
    while (lastLampBreakSeqSent < s.lampBreakSeq) { lastLampBreakSeqSent++; net.broadcastWorldEvent({ type: 'lamp_broken', seq: lastLampBreakSeqSent }) }
    while (lastLampRepairSeqSent < s.repairSeq) { lastLampRepairSeqSent++; net.broadcastWorldEvent({ type: 'lamp_repaired', seq: lastLampRepairSeqSent }) }
    while (lastHydrantBurstSeqSent < s.waterSeq) { lastHydrantBurstSeqSent++; net.broadcastWorldEvent({ type: 'hydrant_burst', seq: lastHydrantBurstSeqSent }) }
    while (lastHydrantRepairSeqSent < s.hydrantRepairSeq) { lastHydrantRepairSeqSent++; net.broadcastWorldEvent({ type: 'hydrant_repaired', seq: lastHydrantRepairSeqSent }) }
    while (lastBenchBreakSeqSent < s.benchBreakSeq) { lastBenchBreakSeqSent++; net.broadcastWorldEvent({ type: 'bench_broken', seq: lastBenchBreakSeqSent }) }
    while (lastBenchRepairSeqSent < s.benchRepairSeq) { lastBenchRepairSeqSent++; net.broadcastWorldEvent({ type: 'bench_repaired', seq: lastBenchRepairSeqSent }) }
    while (lastCurbScrapeSeqSent < s.curbScrapeSeq) { lastCurbScrapeSeqSent++; net.broadcastWorldEvent({ type: 'curb_scrape', seq: lastCurbScrapeSeqSent }) }
  }

  const pressedKeys = new Set<string>()
  let mouseFire = false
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
      if (isQualityTier(nextTier)) { quality = nextTier; rebuildPipeline(); renderFrame() }
    })
  }

  window.addEventListener('keydown', (e) => {
    audio.unlock()
    const k = e.key.toLowerCase()
    pressedKeys.add(k)
    if (k === 'r' && mode !== 'client') { sim.reset(42); resetEventTrackers(); audio.syncCounters(tmpTel); renderFrame() }
    else if (k === 't' && mode !== 'client') unlockAndCycleTime()
    else if (k === 'm') toggleMute()
  })
  window.addEventListener('keyup', (e) => pressedKeys.delete(e.key.toLowerCase()))
  canvas.addEventListener('pointerdown', () => { audio.unlock(); mouseFire = true })
  window.addEventListener('pointerup', () => { mouseFire = false })
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    composer?.setSize(window.innerWidth, window.innerHeight)
    renderFrame()
  })

  function readInputBits(): number {
    if (forcedInputBits !== null) return forcedInputBits
    let bits = 0
    if (pressedKeys.has('w') || pressedKeys.has('arrowup')) bits |= INPUT_THROTTLE
    if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) bits |= INPUT_BRAKE
    if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) bits |= INPUT_LEFT
    if (pressedKeys.has('d') || pressedKeys.has('arrowright')) bits |= INPUT_RIGHT
    if (pressedKeys.has(' ') || mouseFire) bits |= INPUT_FIRE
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
      if (ev.type === 'lamp_damaged') audio.recordRemoteEvent('lamp_damage')
      else if (ev.type === 'lamp_broken') audio.recordRemoteEvent('lamp_break')
      else if (ev.type === 'lamp_repaired') audio.recordRemoteEvent('lamp_repair')
      else if (ev.type === 'hydrant_burst') audio.recordRemoteEvent('water')
      else if (ev.type === 'hydrant_repaired') audio.recordRemoteEvent('hydrant_repair')
      else if (ev.type === 'bench_broken') audio.recordRemoteEvent('bench_break')
      else if (ev.type === 'bench_repaired') audio.recordRemoteEvent('bench_repair')
      else if (ev.type === 'curb_scrape') audio.recordRemoteEvent('curb_scrape')
      else if (ev.type === 'shot_fired') audio.recordRemoteEvent('shot')
      else if (ev.type === 'crash_hit') audio.recordRemoteEvent('crash')
      else if (ev.type === 'spark') audio.recordRemoteEvent('spark')
      else if (ev.type === 'time_changed') sim.setTimeOfDay(ev.timeOfDay)
    },
  })

  rebuildPipeline()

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
    composer?.dispose()
    env.sun.shadow.map?.dispose()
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
    renderer.dispose()
    audio.dispose()
    net.dispose()
    sim.dispose()
  })

  function syncPoolsFromWasm(): number {
    const { count, data } = sim.readInstances()
    let bm = 0, be = 0, rd = 0, sw = 0, sd = 0, gr = 0, oc = 0
    let lp = 0, lb = 0, lpool = 0, pm = 0, hy = 0, sh = 0, bn = 0, rk = 0, cl = 0, pd = 0
    let sp = 0, wc = 0, wt = 0, sm = 0, sk = 0, tr = 0, cc = 0, cb = 0, hc = 0
    const isLow = quality === 'low'
    const isMed = quality === 'medium'
    const carZ = tmpTel.vehicle.z
    const carX = tmpTel.vehicle.x
    const hlOn = tmpTel.fx.headlightIntensity > 0.1
    let nearDistA = Infinity, nearXA = 0, nearZA = 0
    let nearDistB = Infinity, nearXB = 0, nearZB = 0

    for (let i = 0; i < count; i++) {
      const o = i * INSTANCE_STRIDE
      const kind = data[o]
      const px = data[o + 1], py = data[o + 2], pz = data[o + 3]
      const yaw = data[o + 4], pitch = data[o + 5], roll = data[o + 6]
      const sx = data[o + 7], sy = data[o + 8], sz = data[o + 9]
      const r = data[o + 10], g = data[o + 11], b = data[o + 12], flags = data[o + 13]
      const dzCar = Math.abs(pz - carZ)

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
          carShadowProxyPool.setMatrixAt(cc, tmpMat)
          cc++
        }
        if (cb < CAP_CAR) {
          tmpPos.set(px, Math.max(0.022, py + 0.020), pz)
          tmpEuler.set(0, yaw, 0, 'YXZ'); tmpQuat.setFromEuler(tmpEuler)
          tmpScale.set(3.0, 1.0, 5.4); tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.carBlobPool.setMatrixAt(cb, tmpMat); cb++
        }
        if (hlOn && hc < CAP_CAR) {
          const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
          tmpPos.set(px + fx * 7.8, Math.max(0.032, py + 0.03), pz + fz * 7.8)
          tmpEuler.set(0, yaw, 0, 'YXZ'); tmpQuat.setFromEuler(tmpEuler)
          tmpScale.set(1, 1, 1); tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.carHeadlightConePool.setMatrixAt(hc, tmpMat); hc++
        }
      } else if (kind === MESH_LAMP_POLE) {
        if (isLow && dzCar > 44) continue
        if (lp < CAP_LAMP) { lampPolePool.setMatrixAt(lp, tmpMat); lp++ }
      } else if (kind === MESH_LAMP_BULB) {
        if (isLow && dzCar > 44) continue
        if (lb < CAP_LAMP) { lampBulbPool.setMatrixAt(lb, tmpMat); lampBulbPool.setColorAt(lb, tmpColor); lb++ }
      } else if (kind === MESH_LAMP_POOL) {
        if (lpool < CAP_LAMP_POOL) {
          vfx.lampPoolMesh.setMatrixAt(lpool, tmpMat); vfx.lampPoolMesh.setColorAt(lpool, tmpColor); lpool++
          if (py > 0.15) {
            const dSq = (px - carX) ** 2 + (pz - carZ) ** 2
            if (dSq < nearDistA) {
              nearDistB = nearDistA; nearXB = nearXA; nearZB = nearZA
              nearDistA = dSq; nearXA = px; nearZA = pz
            } else if (dSq < nearDistB) {
              nearDistB = dSq; nearXB = px; nearZB = pz
            }
          }
        }
      } else if (kind === MESH_PALM) {
        if (isLow && (Math.abs(px) > 16 || dzCar > 44)) continue
        if (isMed && ((Math.abs(px) > 18 && dzCar > 38) || dzCar > 65)) continue
        if (pm < CAP_PALM) { for (const p of palmPools) p.setMatrixAt(pm, tmpMat); pm++ }
      } else if (kind === MESH_HYDRANT) {
        if (hy < CAP_HYDRANT) { for (const p of hydrantPools) p.setMatrixAt(hy, tmpMat); hy++ }
      } else if (kind === MESH_SHRUB) {
        if (isLow) continue
        if (isMed && dzCar > 34) continue
        if (sh < CAP_SHRUB) { for (const p of shrubPools) p.setMatrixAt(sh, tmpMat); sh++ }
      } else if (kind === MESH_BENCH) {
        if (isLow && dzCar > 44) continue
        if (isMed && dzCar > 58) continue
        if (bn < CAP_BENCH) { for (const p of benchPools) p.setMatrixAt(bn, tmpMat); bn++ }
      } else if (kind === MESH_ROCK) {
        if (isLow && (Math.abs(px) > 25 || dzCar > 44)) continue
        if (isMed && dzCar > 52) continue
        if (rk < CAP_ROCK) { for (const p of rockPools) p.setMatrixAt(rk, tmpMat); rk++ }
      } else if (kind === MESH_CLIFF) {
        if (isLow) continue
        if (cl < CAP_CLIFF) { for (const p of cliffPools) p.setMatrixAt(cl, tmpMat); cl++ }
      } else if (kind === MESH_PUDDLE) {
        if (pd < CAP_HYDRANT) { vfx.puddlePool.setMatrixAt(pd, tmpMat); pd++ }
      } else if (kind === MESH_SKID) {
        if (sk < CAP_SKID) {
          vfx.skidPool.setMatrixAt(sk, tmpMat)
          vfx.skidOpacityAttr.setX(sk, Math.max(0.05, Math.min(1.0, flags)))
          sk++
        }
      } else if (kind === MESH_ROAD) {
        if (rd < CAP_ROAD) { roadPool.setMatrixAt(rd, tmpMat); rd++ }
      } else if (kind === MESH_SIDEWALK) {
        if (sw < CAP_SIDEWALK) { sidewalkPool.setMatrixAt(sw, tmpMat); sidewalkPool.setColorAt(sw, tmpColor); sw++ }
      } else if (kind === MESH_SAND) {
        if (sd < CAP_SAND) { sandPool.setMatrixAt(sd, tmpMat); sd++ }
      } else if (kind === MESH_GRASS) {
        if (gr < CAP_GRASS) { grassPool.setMatrixAt(gr, tmpMat); gr++ }
      } else if (kind === MESH_OCEAN) {
        if (oc < CAP_OCEAN) { oceanPool.setMatrixAt(oc, tmpMat); oc++ }
      } else if (kind === MESH_SPARK) {
        if ((Math.round(flags) & FLAG_EMISSIVE) === 0 && vfx.woodChipPool) {
          if (wc < CAP_SPARK) {
            vfx.woodChipPool.setMatrixAt(wc, tmpMat)
            tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
            vfx.woodChipPool.setColorAt(wc, tmpColor)
            wc++
          }
        } else if (sp < CAP_SPARK) {
          vfx.sparkPool.setMatrixAt(sp, tmpMat)
          vfx.sparkPool.setColorAt(sp, tmpColor)
          sp++
        }
      } else if (kind === MESH_WATER) {
        if (wt < CAP_WATER) {
          tmpEuler.set(0, camera.rotation.y, 0, 'YXZ'); tmpQuat.setFromEuler(tmpEuler)
          tmpMat.compose(tmpPos, tmpQuat, tmpScale)
          vfx.waterPool.setMatrixAt(wt, tmpMat); vfx.waterPool.setColorAt(wt, tmpColor); wt++
        }
      } else if (kind === MESH_SMOKE) {
        if (sm < CAP_SMOKE) {
          vfx.smokePool.setMatrixAt(sm, tmpMat)
          vfx.smokePool.setColorAt(sm, tmpColor)
          vfx.smokeOpacityAttr.setX(sm, Math.max(0.05, Math.min(1.0, flags)))
          sm++
        }
      } else if (kind === MESH_TRACER) {
        if (tr < CAP_TRACER) { vfx.tracerPool.setMatrixAt(tr, tmpMat); vfx.tracerPool.setColorAt(tr, tmpColor); tr++ }
      } else if ((Math.round(flags) & FLAG_EMISSIVE) !== 0) {
        if (be < CAP_BOX) { boxEmissivePool.setMatrixAt(be, tmpMat); boxEmissivePool.setColorAt(be, tmpColor); be++ }
      } else if (bm < CAP_BOX) {
        boxMattePool.setMatrixAt(bm, tmpMat)
        tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
        boxMattePool.setColorAt(bm, tmpColor)
        bm++
      }
    }

    if (quality !== 'low' && tmpTel.fx.headlightIntensity > 0.20) {
      if (nearDistA < 1200) {
        env.lampLightA.position.set(nearXA, 4.9, nearZA)
        env.lampLightA.intensity = 22.0 * tmpTel.fx.headlightIntensity
      } else env.lampLightA.intensity = 0
      if (nearDistB < 1600) {
        env.lampLightB.position.set(nearXB, 4.9, nearZB)
        env.lampLightB.intensity = 18.0 * tmpTel.fx.headlightIntensity
      } else env.lampLightB.intensity = 0
    } else {
      env.lampLightA.intensity = 0
      env.lampLightB.intensity = 0
    }

    boxMattePool.count = bm; boxEmissivePool.count = be; roadPool.count = rd; sidewalkPool.count = sw
    sandPool.count = sd; grassPool.count = gr; oceanPool.count = oc
    lampPolePool.count = lp; lampBulbPool.count = lb; vfx.lampPoolMesh.count = lpool
    for (const p of palmPools) p.count = pm
    for (const p of hydrantPools) p.count = hy
    for (const p of shrubPools) p.count = sh
    for (const p of benchPools) p.count = bn
    for (const p of rockPools) p.count = rk
    for (const p of cliffPools) p.count = cl
    vfx.puddlePool.count = pd; vfx.skidPool.count = sk
    vfx.sparkPool.count = sp; if (vfx.woodChipPool) vfx.woodChipPool.count = wc
    vfx.waterPool.count = wt; vfx.smokePool.count = sm; vfx.tracerPool.count = tr
    carBodyPool.count = cc; carGlassPool.count = cc; carTiresPool.count = cc; carRimsPool.count = cc
    carTrimPool.count = cc; carHeadlightPool.count = cc; carTaillightPool.count = cc
    carShadowProxyPool.count = cc
    vfx.carBlobPool.count = cb; vfx.carHeadlightConePool.count = hc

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
  let lastReticleOpacity = ''
  let lastHudNet = ''
  let lastHudTime = ''
  let lastHudLamps = ''
  let lastHudHydrants = ''
  let lastHudBenches = ''
  let lastHudPlayers = ''
  let lastHudPerfPill = ''
  let lastHudSpeedNum = ''
  let lastFrameTime = performance.now()
  let simAccumMs = 0

  function snapshotDebugTelemetry(): DebugTelemetry {
    const t = sim.readTelemetry()
    const shadowVramMB = quality === 'high' ? 16 : quality === 'medium' ? 4 : 0
    const textureVramMB = Number((baseTextureVramMB + shadowVramMB).toFixed(2))
    return { ...t, quality, instanceCount: lastInstanceCount, drawCalls: lastDrawCalls, triangles: lastTriangles, textureVramMB }
  }

  function renderFrame(): void {
    sim.readTelemetryInto(tmpTel)
    const atm = env.applyAtmosphere(tmpTel.world.timeOfDay, tmpTel.fx.headlightIntensity, tmpAtm)
    currentTlBase = atm.tlBaseBoost
    currentTlBrake = atm.tlBrakeBoost
    vfx.hlOpacityUniform.value = tmpTel.fx.headlightIntensity * 0.95

    const instanceCount = syncPoolsFromWasm()
    const activePlayers = sim.readActivePlayerCount()
    const netStatus = net.fillStatus(tmpNetStatus)

    env.oceanTimeUniform.value = tmpTel.tick * 0.016
    env.windTimeUniform.value = tmpTel.tick * 0.016

    audio.updateFromTelemetry(tmpTel, mode === 'client')

    const nextReticleOpacity = !manualCamera && (readInputBits() & INPUT_FIRE) !== 0 ? '0.85' : '0'
    if (nextReticleOpacity !== lastReticleOpacity) { lastReticleOpacity = nextReticleOpacity; reticleEl.style.opacity = nextReticleOpacity }
    if (!manualCamera) {
      if (camera.fov !== tmpTel.fx.camFov) { camera.fov = tmpTel.fx.camFov; camera.updateProjectionMatrix() }
      camera.position.set(tmpTel.camera.pos[0], tmpTel.camera.pos[1], tmpTel.camera.pos[2])
      camera.lookAt(tmpTel.camera.target[0], tmpTel.camera.target[1], tmpTel.camera.target[2])
    } else if (camera.fov !== 56) {
      camera.fov = 56; camera.updateProjectionMatrix()
    }

    const snap = quality === 'high' ? 48 / 2048 : 48 / 1024
    const tx = Math.round(tmpTel.vehicle.x / snap) * snap
    const tz = Math.round(tmpTel.vehicle.z / snap) * snap
    env.sun.target.position.set(tx, 0, tz)
    env.sun.position.copy(env.sun.target.position).add(env.sunOffsetVec)

    renderer.info.reset()
    if (composer) composer.render()
    else renderer.render(scene, camera)

    lastInstanceCount = instanceCount
    lastDrawCalls = renderer.info.render.calls
    lastTriangles = renderer.info.render.triangles

    const nextHudNet = mode === 'solo' ? 'SOLO' : mode === 'host' ? `HOST (${netStatus.peerCount})` : `CLIENT #${netStatus.localPlayerId >= 0 ? netStatus.localPlayerId : '?'}`
    if (nextHudNet !== lastHudNet) { lastHudNet = nextHudNet; hudNet.textContent = nextHudNet }
    const nextHudTime = formatClock(tmpTel.world.timeOfDay)
    if (nextHudTime !== lastHudTime) { lastHudTime = nextHudTime; hudTime.textContent = nextHudTime }
    const nextHudLamps = `${tmpTel.world.lampsLit} LIT · ${tmpTel.world.lampsBroken} DOWN`
    if (nextHudLamps !== lastHudLamps) { lastHudLamps = nextHudLamps; hudLamps.textContent = nextHudLamps }
    const nextHudHydrants = `${NUM_HYDRANTS - tmpTel.world.hydrantsBroken} OK · ${tmpTel.world.hydrantsBroken} JET`
    if (nextHudHydrants !== lastHudHydrants) { lastHudHydrants = nextHudHydrants; hudHydrants.textContent = nextHudHydrants }
    const nextHudBenches = `${NUM_BENCHES - tmpTel.world.benchesBroken} OK · ${tmpTel.world.benchesBroken} DOWN`
    if (nextHudBenches !== lastHudBenches) { lastHudBenches = nextHudBenches; hudBenches.textContent = nextHudBenches }
    const nextHudPlayers = String(activePlayers)
    if (nextHudPlayers !== lastHudPlayers) { lastHudPlayers = nextHudPlayers; hudPlayers.textContent = nextHudPlayers }
    const nextHudPerfPill = `${lastDrawCalls} draws · ${currentFps > 0 ? currentFps : 60} fps`
    if (nextHudPerfPill !== lastHudPerfPill) { lastHudPerfPill = nextHudPerfPill; hudPerfPill.textContent = nextHudPerfPill }
    const nextHudSpeedNum = String(Math.round(Math.abs(tmpTel.vehicle.speed) * 3.6))
    if (nextHudSpeedNum !== lastHudSpeedNum) { lastHudSpeedNum = nextHudSpeedNum; hudSpeedNum.textContent = nextHudSpeedNum }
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
      if (mode === 'host') { net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: hours }); net.broadcastSnapshot(sim.writeSnapshotBytes()) }
      renderFrame(); return snapshotDebugTelemetry()
    },
    setQuality(tier) { if (isQualityTier(tier)) { quality = tier; rebuildPipeline() } renderFrame(); return snapshotDebugTelemetry() },
    getQuality: () => quality,
    addPlayer(playerId) { sim.addPlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    removePlayer(playerId) { sim.removePlayer(playerId); renderFrame(); return snapshotDebugTelemetry() },
    reset(seed = 42) {
      manualCamera = false; sim.reset(seed); resetEventTrackers(); audio.syncCounters(tmpTel)
      if (mode === 'host') net.broadcastSnapshot(sim.writeSnapshotBytes())
      renderFrame(); return snapshotDebugTelemetry()
    },
    stepTicks(bits, count, dtMs = 16) {
      for (let i = 0; i < count; i++) { sim.step(bits, dtMs); sim.readTelemetryInto(tmpTel); audio.updateFromTelemetry(tmpTel, mode === 'client') }
      renderFrame(); return snapshotDebugTelemetry()
    },
    setCamera(pos, target) { manualCamera = true; camera.position.set(pos[0], pos[1], pos[2]); camera.lookAt(target[0], target[1], target[2]); renderFrame(); return snapshotDebugTelemetry() },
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
      fpsFrames = 0; lastFpsSampleTime = now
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
