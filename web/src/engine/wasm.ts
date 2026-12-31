import {
  INSTANCE_STRIDE,
  MAX_PLAYERS,
  PLAYER_TELEMETRY_FLOATS,
} from './abi'

export const BASE_TELEMETRY_FLOATS = 24

export interface WorldAbiConfig {
  telemetryFloats: number
  snapshotFloats: number
}

export interface PlayerState {
  id: number
  active: boolean
  x: number
  y: number
  z: number
  yaw: number
  speed: number
}

export interface SimTelemetry {
  camera: { pos: [number, number, number]; target: [number, number, number] }
  vehicle: { x: number; y: number; z: number; yaw: number; speed: number }
  world: {
    timeOfDay: number
  }
  fx: {
    engineRpm: number
    tireSlip: number
    braking: boolean
    headlightIntensity: number
    camFov: number
    impactShake: number
    activeSmoke: number
    activeSkids: number
  }
  sfx: {
    wallBumpSeq: number
    resetSeq: number
    tireSlipFrames: number
  }
  tick: number
  memoryBytes: number
  worldTelemetry?: Float32Array
}

interface BloodSimExports {
  memory: WebAssembly.Memory
  blood_alloc: (size: number, align: number) => number
  blood_free: (ptr: number, size: number) => void
  __wasm_call_ctors?: () => void
  sim_create: (seed: number) => bigint
  sim_destroy: (handle: bigint) => number
  sim_reset: (handle: bigint, seed: number) => number
  sim_set_time_of_day: (handle: bigint, hoursX100: number) => number
  sim_set_local_player: (handle: bigint, playerId: number) => number
  sim_add_player: (handle: bigint, playerId: number) => number
  sim_remove_player: (handle: bigint, playerId: number) => number
  sim_set_player_input: (handle: bigint, playerId: number, inputBits: number) => number
  sim_step: (handle: bigint, inputBits: number, dtMs: number) => number
  sim_step_world: (handle: bigint, dtMs: number) => number
  sim_instance_count: (handle: bigint) => number
  sim_snapshot_floats: () => number
  sim_instance_stride: () => number
  sim_telemetry_floats: () => number
  sim_write_instances: (handle: bigint, ptr: number, len: number) => number
  sim_write_telemetry: (handle: bigint, ptr: number, len: number) => number
  sim_write_player_telemetry: (handle: bigint, playerId: number, ptr: number, len: number) => number
  sim_write_snapshot: (handle: bigint, ptr: number, len: number) => number
  sim_apply_snapshot: (handle: bigint, ptr: number, len: number) => number
}

export class SimBridge {
  private readonly ex: BloodSimExports
  private readonly handle: bigint
  private readonly telemetryFloats: number
  private readonly extraCount: number
  private readonly snapFloats: number
  private instPtr = 0
  private instCapFloats = 0
  private readonly telPtr: number
  private readonly playerTelPtr: number
  private readonly snapPtr: number
  private cachedBuffer: ArrayBufferLike | null = null
  private telView: Float32Array | null = null
  private playerTelView: Float32Array | null = null
  private snapView: Float32Array | null = null
  private instView: Float32Array | null = null
  private readonly emptyF32 = new Float32Array(0)
  private readonly instResult: { count: number; data: Float32Array } = { count: 0, data: new Float32Array(0) }
  private disposed = false

  private constructor(ex: BloodSimExports, handle: bigint, abi: WorldAbiConfig) {
    this.ex = ex
    this.handle = handle
    this.telemetryFloats = abi.telemetryFloats
    this.extraCount = Math.max(0, this.telemetryFloats - BASE_TELEMETRY_FLOATS)
    this.snapFloats = ex.sim_snapshot_floats() >>> 0
    if (this.snapFloats !== abi.snapshotFloats) {
      throw new Error(`Snapshot ABI mismatch: WASM=${this.snapFloats}, TS=${abi.snapshotFloats}`)
    }
    const wasmStride = ex.sim_instance_stride() >>> 0
    if (wasmStride !== INSTANCE_STRIDE) {
      throw new Error(`Instance stride ABI mismatch: WASM=${wasmStride}, TS=${INSTANCE_STRIDE}`)
    }
    const wasmTelFloats = ex.sim_telemetry_floats() >>> 0
    if (wasmTelFloats !== abi.telemetryFloats) {
      throw new Error(`Telemetry ABI mismatch: WASM=${wasmTelFloats}, TS=${abi.telemetryFloats}`)
    }
    this.telPtr = this.allocBytes(this.telemetryFloats * 4)
    this.playerTelPtr = this.allocBytes(PLAYER_TELEMETRY_FLOATS * 4)
    this.snapPtr = this.allocBytes(this.snapFloats * 4)
  }

  static async load(url: string, seed: number, abi: WorldAbiConfig): Promise<SimBridge> {
    const resp = await fetch(url)
    if (!resp.ok) throw new Error(`Failed to fetch ${url}: ${resp.status} ${resp.statusText}`)
    const bytes = await resp.arrayBuffer()
    const { module, instance } = await WebAssembly.instantiate(bytes, {})
    const imports = WebAssembly.Module.imports(module)
    if (imports.length > 0) {
      throw new Error(`Unexpected WASM host imports: ${imports.map((i) => `${i.module}.${i.name}`).join(', ')}`)
    }
    const ex = instance.exports as unknown as BloodSimExports
    if (typeof ex.__wasm_call_ctors === 'function') ex.__wasm_call_ctors()
    const handle = ex.sim_create(seed >>> 0)
    if (handle === 0n) throw new Error('sim_create returned null handle (0n)')
    return new SimBridge(ex, handle, abi)
  }

  private allocBytes(byteLength: number): number {
    const ptr = this.ex.blood_alloc(byteLength, 16) >>> 0
    if (ptr === 0) throw new Error(`blood_alloc failed for ${byteLength} bytes`)
    return ptr
  }

  private refreshViewsIfNeeded(): void {
    const buf = this.ex.memory.buffer
    if (buf === this.cachedBuffer) return
    this.cachedBuffer = buf
    this.telView = new Float32Array(buf, this.telPtr, this.telemetryFloats)
    this.playerTelView = new Float32Array(buf, this.playerTelPtr, PLAYER_TELEMETRY_FLOATS)
    this.snapView = new Float32Array(buf, this.snapPtr, this.snapFloats)
    this.instView = this.instPtr !== 0 ? new Float32Array(buf, this.instPtr, this.instCapFloats) : null
  }

  private ensureInstanceScratch(floatCount: number): void {
    if (floatCount <= this.instCapFloats) return
    if (this.instPtr !== 0) {
      this.ex.blood_free(this.instPtr, this.instCapFloats * 4)
      this.instPtr = 0
      this.instCapFloats = 0
      this.instView = null
    }
    let next = 256 * INSTANCE_STRIDE
    while (next < floatCount) next *= 2
    this.instPtr = this.allocBytes(next * 4)
    this.instCapFloats = next
    this.cachedBuffer = null
    this.refreshViewsIfNeeded()
  }

  reset(seed = 42): void {
    if (this.disposed) return
    if ((this.ex.sim_reset(this.handle, seed >>> 0) >>> 0) !== 1) throw new Error('sim_reset failed')
  }

  setTimeOfDay(hours: number): void {
    if (this.disposed) return
    const wrapped = ((hours % 24) + 24) % 24
    const x100 = Math.round(wrapped * 100) >>> 0
    if ((this.ex.sim_set_time_of_day(this.handle, x100) >>> 0) !== 1) throw new Error(`sim_set_time_of_day(${hours}) failed`)
  }

  setLocalPlayer(playerId: number): void {
    if (this.disposed) return
    if ((this.ex.sim_set_local_player(this.handle, playerId >>> 0) >>> 0) !== 1) throw new Error(`sim_set_local_player(${playerId}) failed`)
  }

  addPlayer(playerId: number): void {
    if (this.disposed) return
    if ((this.ex.sim_add_player(this.handle, playerId >>> 0) >>> 0) !== 1) throw new Error(`sim_add_player(${playerId}) failed`)
  }

  removePlayer(playerId: number): void {
    if (this.disposed) return
    if ((this.ex.sim_remove_player(this.handle, playerId >>> 0) >>> 0) !== 1) throw new Error(`sim_remove_player(${playerId}) failed`)
  }

  setPlayerInput(playerId: number, inputBits: number): void {
    if (this.disposed) return
    if ((this.ex.sim_set_player_input(this.handle, playerId >>> 0, inputBits >>> 0) >>> 0) !== 1) throw new Error(`sim_set_player_input(${playerId}) failed`)
  }

  step(inputBits: number, dtMs = 16): void {
    if (this.disposed) return
    if ((this.ex.sim_step(this.handle, inputBits >>> 0, dtMs >>> 0) >>> 0) !== 1) throw new Error('sim_step failed')
  }

  stepWorld(dtMs = 16): void {
    if (this.disposed) return
    if ((this.ex.sim_step_world(this.handle, dtMs >>> 0) >>> 0) !== 1) throw new Error('sim_step_world failed')
  }

  writeSnapshotBytes(): ArrayBuffer {
    if (this.disposed) return new ArrayBuffer(0)
    const got = this.ex.sim_write_snapshot(this.handle, this.snapPtr, this.snapFloats) >>> 0
    if (got !== this.snapFloats) throw new Error(`sim_write_snapshot wrote ${got}, expected ${this.snapFloats}`)
    this.refreshViewsIfNeeded()
    return this.snapView!.slice().buffer
  }

  applySnapshot(floats: Float32Array): boolean {
    if (this.disposed || floats.length < this.snapFloats) return false
    this.refreshViewsIfNeeded()
    this.snapView!.set(floats.subarray(0, this.snapFloats))
    return (this.ex.sim_apply_snapshot(this.handle, this.snapPtr, this.snapFloats) >>> 0) === 1
  }

  readActivePlayerCount(): number {
    if (this.disposed) return 0
    this.refreshViewsIfNeeded()
    const buf = this.playerTelView!
    let active = 0
    for (let id = 0; id < MAX_PLAYERS; id++) {
      const got = this.ex.sim_write_player_telemetry(this.handle, id, this.playerTelPtr, PLAYER_TELEMETRY_FLOATS) >>> 0
      if (got !== PLAYER_TELEMETRY_FLOATS) continue
      if (buf[0] > 0.5) active++
    }
    return active
  }

  readAllPlayers(): PlayerState[] {
    const out: PlayerState[] = []
    if (this.disposed) return out
    this.refreshViewsIfNeeded()
    const buf = this.playerTelView!
    for (let id = 0; id < MAX_PLAYERS; id++) {
      const got = this.ex.sim_write_player_telemetry(this.handle, id, this.playerTelPtr, PLAYER_TELEMETRY_FLOATS) >>> 0
      if (got !== PLAYER_TELEMETRY_FLOATS) continue
      out.push({ id, active: buf[0] > 0.5, x: buf[1], y: buf[2], z: buf[3], yaw: buf[4], speed: buf[5] })
    }
    return out
  }

  readInstances(): { count: number; data: Float32Array } {
    if (this.disposed) {
      this.instResult.count = 0
      this.instResult.data = this.emptyF32
      return this.instResult
    }
    const count = this.ex.sim_instance_count(this.handle) >>> 0
    if (count === 0) {
      this.instResult.count = 0
      this.instResult.data = this.emptyF32
      return this.instResult
    }
    this.ensureInstanceScratch(count * INSTANCE_STRIDE)
    this.refreshViewsIfNeeded()
    const copied = this.ex.sim_write_instances(this.handle, this.instPtr, this.instCapFloats) >>> 0
    if (copied !== count) throw new Error(`sim_write_instances copied ${copied}, expected ${count}`)
    this.instResult.count = copied
    this.instResult.data = this.instView!
    return this.instResult
  }

  readTelemetryInto(target: SimTelemetry): SimTelemetry {
    const got = this.ex.sim_write_telemetry(this.handle, this.telPtr, this.telemetryFloats) >>> 0
    if (got !== this.telemetryFloats) throw new Error(`sim_write_telemetry wrote ${got}, expected ${this.telemetryFloats}`)
    this.refreshViewsIfNeeded()
    const buf = this.telView!
    target.camera.pos[0] = buf[0]
    target.camera.pos[1] = buf[1]
    target.camera.pos[2] = buf[2]
    target.camera.target[0] = buf[3]
    target.camera.target[1] = buf[4]
    target.camera.target[2] = buf[5]
    target.vehicle.x = buf[6]
    target.vehicle.y = buf[7]
    target.vehicle.z = buf[8]
    target.vehicle.yaw = buf[9]
    target.vehicle.speed = buf[10]
    target.tick = Math.round(buf[11])
    target.world.timeOfDay = buf[12]
    target.fx.engineRpm = buf[13]
    target.fx.tireSlip = buf[14]
    target.fx.braking = buf[15] > 0.5
    target.fx.headlightIntensity = buf[16]
    target.fx.camFov = buf[17]
    target.fx.impactShake = buf[18]
    target.sfx.wallBumpSeq = Math.round(buf[19])
    target.sfx.resetSeq = Math.round(buf[20])
    target.sfx.tireSlipFrames = Math.round(buf[21])
    target.fx.activeSmoke = Math.round(buf[22])
    target.fx.activeSkids = Math.round(buf[23])
    if (this.extraCount > 0) {
      if (!target.worldTelemetry || target.worldTelemetry.length !== this.extraCount) {
        target.worldTelemetry = new Float32Array(this.extraCount)
      }
      target.worldTelemetry.set(buf.subarray(BASE_TELEMETRY_FLOATS, this.telemetryFloats))
    }
    target.memoryBytes = this.ex.memory.buffer.byteLength
    return target
  }

  readTelemetry(): SimTelemetry {
    return this.readTelemetryInto({
      camera: { pos: [0, 0, 0], target: [0, 0, 0] },
      vehicle: { x: 0, y: 0, z: 0, yaw: 0, speed: 0 },
      world: { timeOfDay: 0 },
      fx: {
        engineRpm: 0,
        tireSlip: 0,
        braking: false,
        headlightIntensity: 0,
        camFov: 56,
        impactShake: 0,
        activeSmoke: 0,
        activeSkids: 0,
      },
      sfx: { wallBumpSeq: 0, resetSeq: 0, tireSlipFrames: 0 },
      tick: 0,
      memoryBytes: 0,
      worldTelemetry: this.extraCount > 0 ? new Float32Array(this.extraCount) : undefined,
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.instPtr !== 0) {
      this.ex.blood_free(this.instPtr, this.instCapFloats * 4)
      this.instPtr = 0
      this.instCapFloats = 0
    }
    this.ex.blood_free(this.telPtr, this.telemetryFloats * 4)
    this.ex.blood_free(this.playerTelPtr, PLAYER_TELEMETRY_FLOATS * 4)
    this.ex.blood_free(this.snapPtr, this.snapFloats * 4)
    this.ex.sim_destroy(this.handle)
  }
}
