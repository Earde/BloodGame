import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { P2PNet, type NetMode, type NetStatus, type SignalKind } from './net'
import {
  FLAG_EMISSIVE,
  FLAG_SHINY,
  INPUT_BRAKE,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_THROTTLE,
  INSTANCE_STRIDE,
  MESH_CAR,
  MESH_WHEEL,
  SimBridge,
  type PlayerState,
  type SimTelemetry,
} from './wasm'

const MAX_INSTANCES_PER_POOL = 512
const MAX_CAR_INSTANCES = 64

interface DebugTelemetry extends SimTelemetry {
  instanceCount: number
  drawCalls: number
  triangles: number
}

interface GameDebugApi {
  ready: boolean
  setPaused: (paused: boolean) => void
  setInput: (inputBits: number) => void
  reset: (seed?: number) => DebugTelemetry
  stepTicks: (inputBits: number, count: number, dtMs?: number) => DebugTelemetry
  setCamera: (pos: [number, number, number], target: [number, number, number]) => DebugTelemetry
  useChaseCamera: () => DebugTelemetry
  getTelemetry: () => DebugTelemetry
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

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  const rawMode = params.get('mode')
  const mode: NetMode = rawMode === 'host' || rawMode === 'client' ? rawMode : 'solo'
  const room = params.get('room') || 'default'
  const signal: SignalKind = params.get('signal') === 'http' ? 'http' : 'broadcast'

  const canvas = document.getElementById('scene') as HTMLCanvasElement | null
  if (!canvas) throw new Error('Missing #scene canvas element')

  const hudNet = document.getElementById('hud-net')!
  const hudPlayers = document.getElementById('hud-players')!
  const hudTick = document.getElementById('hud-tick')!
  const hudSpeed = document.getElementById('hud-speed')!
  const hudPos = document.getElementById('hud-pos')!
  const hudInst = document.getElementById('hud-inst')!
  const hudDraws = document.getElementById('hud-draws')!
  const hudFps = document.getElementById('hud-fps')!

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#7db4e8')
  scene.fog = new THREE.Fog('#9ec7ec', 65, 190)

  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.2, 400)

  // Daylight setup: hemisphere fill + high sun + cool rim fill so shadowed tires and road stay crisp.
  const hemi = new THREE.HemisphereLight('#e6f2ff', '#8a9299', 1.45)
  scene.add(hemi)

  const sun = new THREE.DirectionalLight('#fff6e2', 2.0)
  sun.position.set(22, 68, 36)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.near = 5
  sun.shadow.camera.far = 180
  sun.shadow.camera.left = -60
  sun.shadow.camera.right = 60
  sun.shadow.camera.top = 70
  sun.shadow.camera.bottom = -70
  sun.shadow.bias = -0.0003
  sun.shadow.normalBias = 0.05
  scene.add(sun)

  const fill = new THREE.DirectionalLight('#cfe4ff', 0.65)
  fill.position.set(-28, 24, -30)
  scene.add(fill)

  // Pre-allocated InstancedMesh pools — zero per-frame JS object allocation.
  const boxGeo = new THREE.BoxGeometry(1, 1, 1)
  const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 24)
  wheelGeo.rotateZ(Math.PI / 2) // Orient cylinder axle along local X axis.

  const matteMat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.04 })
  // Keep metalness moderate without an HDR envMap so dark glossy parts (glass/paint) don't crush to black.
  const shinyMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.22 })
  const emissiveMat = new THREE.MeshBasicMaterial({ toneMapped: false })

  const makePool = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    capacity = MAX_INSTANCES_PER_POOL,
  ) => {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity)
    mesh.count = 0
    mesh.castShadow = castShadow
    mesh.receiveShadow = receiveShadow
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  }

  const boxMattePool = makePool(boxGeo, matteMat, true, true)
  const boxShinyPool = makePool(boxGeo, shinyMat, true, true)
  const boxEmissivePool = makePool(boxGeo, emissiveMat, false, false)
  const wheelMattePool = makePool(wheelGeo, matteMat, true, true)
  const wheelShinyPool = makePool(wheelGeo, shinyMat, true, true)

  // Load Blender-built sports_car.glb once and split into 3 instanced draw-call pools.
  const loadCarGeometries = async (): Promise<{
    body: THREE.BufferGeometry
    trim: THREE.BufferGeometry
    lights: THREE.BufferGeometry
  }> => {
    const loader = new GLTFLoader()
    const gltf = await loader.loadAsync('./assets/sports_car.glb')
    gltf.scene.updateMatrixWorld(true)
    const found = new Map<string, THREE.BufferGeometry>()
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const geo = obj.geometry.clone()
        geo.applyMatrix4(obj.matrixWorld)
        found.set(obj.name, geo)
      }
    })
    const body = found.get('car_body')
    const trim = found.get('car_trim')
    const lights = found.get('car_lights')
    if (!body || !trim || !lights) {
      throw new Error(`sports_car.glb missing required meshes (found: ${Array.from(found.keys()).join(', ')})`)
    }
    return { body, trim, lights }
  }

  const [sim, carGeos] = await Promise.all([SimBridge.load('./sim.wasm', 42), loadCarGeometries()])

  const carBodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.28, metalness: 0.22 })
  const carTrimMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.25,
  })
  const carLightsMat = new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true, toneMapped: false })

  const carBodyPool = makePool(carGeos.body, carBodyMat, true, true, MAX_CAR_INSTANCES)
  const carTrimPool = makePool(carGeos.trim, carTrimMat, true, true, MAX_CAR_INSTANCES)
  const carLightsPool = makePool(carGeos.lights, carLightsMat, false, false, MAX_CAR_INSTANCES)

  const allPools = [
    boxMattePool,
    boxShinyPool,
    boxEmissivePool,
    wheelMattePool,
    wheelShinyPool,
    carBodyPool,
    carTrimPool,
    carLightsPool,
  ]

  // Reusable math temporaries so render loop allocates nothing.
  const tmpPos = new THREE.Vector3()
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()
  const yAxis = new THREE.Vector3(0, 1, 0)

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

  const pressedKeys = new Set<string>()
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase()
    pressedKeys.add(k)
    if (k === 'r' && mode !== 'client') {
      sim.reset(42)
      renderFrame()
    }
  })
  window.addEventListener('keyup', (e) => {
    pressedKeys.delete(e.key.toLowerCase())
  })
  window.addEventListener('resize', () => {
    const w = window.innerWidth
    const h = window.innerHeight
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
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
    onAssignedPlayer(playerId) {
      sim.setLocalPlayer(playerId)
    },
    onPeerJoin(playerId) {
      sim.addPlayer(playerId)
      net.broadcastSnapshot(sim.writeSnapshotBytes())
    },
    onPeerLeave(playerId) {
      sim.removePlayer(playerId)
      net.broadcastSnapshot(sim.writeSnapshotBytes())
    },
    onPeerInput(playerId, inputBits) {
      sim.setPlayerInput(playerId, inputBits)
    },
    onSnapshot(floats) {
      sim.applySnapshot(floats)
    },
  })

  let stopTicker: (() => void) | null = null
  if (mode === 'host') {
    // Run Host simulation tick inside a Blob Web Worker so background-tab throttling never freezes the lobby.
    stopTicker = createWorkerTicker(16, () => {
      if (paused) return
      sim.setPlayerInput(0, readInputBits())
      sim.stepWorld(16)
      hostTickCounter++
      if (hostTickCounter % 2 === 0) {
        net.broadcastSnapshot(sim.writeSnapshotBytes())
      }
    })
  } else if (mode === 'client') {
    // Send local input to Host at ~30Hz.
    stopTicker = createWorkerTicker(33, () => {
      if (paused) return
      net.sendInput(readInputBits())
    })
  }

  window.addEventListener('beforeunload', () => {
    stopTicker?.()
    net.dispose()
    sim.dispose()
  })

  function syncPoolsFromWasm(): number {
    const { count, data } = sim.readInstances()
    let bm = 0
    let bs = 0
    let be = 0
    let wm = 0
    let ws = 0
    let cc = 0

    for (let i = 0; i < count; i++) {
      const o = i * INSTANCE_STRIDE
      const kind = data[o]
      const px = data[o + 1]
      const py = data[o + 2]
      const pz = data[o + 3]
      const yaw = data[o + 4]
      const sx = data[o + 5]
      const sy = data[o + 6]
      const sz = data[o + 7]
      const r = data[o + 8]
      const g = data[o + 9]
      const b = data[o + 10]
      const flags = data[o + 11]

      tmpPos.set(px, py, pz)
      tmpQuat.setFromAxisAngle(yAxis, yaw)
      tmpScale.set(sx, sy, sz)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)

      if (kind === MESH_CAR) {
        if (cc < MAX_CAR_INSTANCES) {
          carBodyPool.setMatrixAt(cc, tmpMat)
          carBodyPool.setColorAt(cc, tmpColor)
          carTrimPool.setMatrixAt(cc, tmpMat)
          carLightsPool.setMatrixAt(cc, tmpMat)
          cc++
        }
      } else if (kind === MESH_WHEEL) {
        if ((flags & FLAG_SHINY) !== 0) {
          if (ws < MAX_INSTANCES_PER_POOL) {
            wheelShinyPool.setMatrixAt(ws, tmpMat)
            wheelShinyPool.setColorAt(ws, tmpColor)
            ws++
          }
        } else {
          if (wm < MAX_INSTANCES_PER_POOL) {
            wheelMattePool.setMatrixAt(wm, tmpMat)
            wheelMattePool.setColorAt(wm, tmpColor)
            wm++
          }
        }
      } else {
        if ((flags & FLAG_EMISSIVE) !== 0) {
          if (be < MAX_INSTANCES_PER_POOL) {
            boxEmissivePool.setMatrixAt(be, tmpMat)
            boxEmissivePool.setColorAt(be, tmpColor)
            be++
          }
        } else if ((flags & FLAG_SHINY) !== 0) {
          if (bs < MAX_INSTANCES_PER_POOL) {
            boxShinyPool.setMatrixAt(bs, tmpMat)
            boxShinyPool.setColorAt(bs, tmpColor)
            bs++
          }
        } else {
          if (bm < MAX_INSTANCES_PER_POOL) {
            boxMattePool.setMatrixAt(bm, tmpMat)
            boxMattePool.setColorAt(bm, tmpColor)
            bm++
          }
        }
      }
    }

    boxMattePool.count = bm
    boxShinyPool.count = bs
    boxEmissivePool.count = be
    wheelMattePool.count = wm
    wheelShinyPool.count = ws
    carBodyPool.count = cc
    carTrimPool.count = cc
    carLightsPool.count = cc

    for (const pool of allPools) {
      pool.visible = pool.count > 0
      if (pool.count > 0) {
        pool.instanceMatrix.needsUpdate = true
        if (pool.instanceColor) pool.instanceColor.needsUpdate = true
      }
    }
    return count
  }

  function renderFrame(): DebugTelemetry {
    const instanceCount = syncPoolsFromWasm()
    const tel = sim.readTelemetry()
    const netStatus = net.getStatus()
    const activePlayers = sim.readAllPlayers().filter((p) => p.active).length

    if (!manualCamera) {
      camera.position.set(tel.camera.pos[0], tel.camera.pos[1], tel.camera.pos[2])
      camera.lookAt(tel.camera.target[0], tel.camera.target[1], tel.camera.target[2])
    }

    renderer.render(scene, camera)

    lastInstanceCount = instanceCount
    lastDrawCalls = renderer.info.render.calls
    lastTriangles = renderer.info.render.triangles

    if (mode === 'solo') {
      hudNet.textContent = 'SOLO'
    } else if (mode === 'host') {
      hudNet.textContent = `HOST (${netStatus.peerCount} peer)`
    } else {
      const idLabel = netStatus.localPlayerId >= 0 ? `#${netStatus.localPlayerId}` : '?'
      hudNet.textContent = `CLIENT ${idLabel} (${netStatus.dataChannelState.toUpperCase()})`
    }
    hudPlayers.textContent = String(activePlayers)
    hudTick.textContent = String(tel.tick)
    hudSpeed.textContent = `${tel.vehicle.speed.toFixed(1)} m/s`
    hudPos.textContent = `${tel.vehicle.x.toFixed(1)}, ${tel.vehicle.z.toFixed(1)}`
    hudInst.textContent = String(lastInstanceCount)
    hudDraws.textContent = String(lastDrawCalls)
    hudFps.textContent = String(currentFps)

    return {
      ...tel,
      instanceCount: lastInstanceCount,
      drawCalls: lastDrawCalls,
      triangles: lastTriangles,
    }
  }

  function getTelemetry(): DebugTelemetry {
    const tel = sim.readTelemetry()
    return {
      ...tel,
      instanceCount: lastInstanceCount,
      drawCalls: lastDrawCalls,
      triangles: lastTriangles,
    }
  }

  function sampleCanvasStats(): { nonZeroRatio: number; variance: number; uniqueSampleColors: number } {
    const gl = renderer.getContext()
    const w = gl.drawingBufferWidth
    const h = gl.drawingBufferHeight
    const grid = 24
    const px = new Uint8Array(4)
    let nonZero = 0
    let sum = 0
    let sumSq = 0
    const colors = new Set<number>()
    let total = 0

    for (let gy = 0; gy < grid; gy++) {
      const y = Math.floor(((gy + 0.5) / grid) * h)
      for (let gx = 0; gx < grid; gx++) {
        const x = Math.floor(((gx + 0.5) / grid) * w)
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        const r = px[0]
        const g = px[1]
        const b = px[2]
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if (r + g + b > 0) nonZero++
        sum += luma
        sumSq += luma * luma
        // Quantize to 5-bit channels so minor AA jitter doesn't inflate diversity count.
        colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
        total++
      }
    }
    const mean = sum / total
    const variance = sumSq / total - mean * mean
    return {
      nonZeroRatio: nonZero / total,
      variance,
      uniqueSampleColors: colors.size,
    }
  }

  window.__GAME_DEBUG__ = {
    ready: true,
    setPaused(next: boolean) {
      paused = next
    },
    setInput(inputBits: number) {
      forcedInputBits = inputBits
    },
    reset(seed = 42) {
      manualCamera = false
      sim.reset(seed)
      if (mode === 'host') net.broadcastSnapshot(sim.writeSnapshotBytes())
      return renderFrame()
    },
    stepTicks(inputBits: number, count: number, dtMs = 16) {
      for (let i = 0; i < count; i++) {
        sim.step(inputBits, dtMs)
      }
      return renderFrame()
    },
    setCamera(pos: [number, number, number], target: [number, number, number]) {
      manualCamera = true
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(target[0], target[1], target[2])
      return renderFrame()
    },
    useChaseCamera() {
      manualCamera = false
      return renderFrame()
    },
    getTelemetry,
    getPlayers: () => sim.readAllPlayers(),
    getNetStatus: () => net.getStatus(),
    sampleCanvasStats,
  }

  renderFrame()

  function loop(now: number): void {
    requestAnimationFrame(loop)
    fpsFrames++
    if (now - lastFpsSampleTime >= 500) {
      currentFps = Math.round((fpsFrames * 1000) / (now - lastFpsSampleTime))
      fpsFrames = 0
      lastFpsSampleTime = now
    }
    if (!paused) {
      if (mode === 'solo') {
        sim.step(readInputBits(), 16)
      }
      renderFrame()
    }
  }

  requestAnimationFrame(loop)
}

boot().catch((err) => {
  console.error('BloodGame boot failed:', err)
})
