export const INSTANCE_STRIDE = 14
export const TELEMETRY_FLOATS = 35
export const MAX_PLAYERS = 8
export const NUM_HYDRANTS = 3
export const NUM_BENCHES = 4
export const SNAPSHOT_FLOATS = 167
export const PLAYER_TELEMETRY_FLOATS = 6

export const MESH_BOX = 0
export const MESH_WHEEL = 1
export const MESH_CAR = 2
export const MESH_LAMP_POLE = 3
export const MESH_LAMP_BULB = 4
export const MESH_PALM = 5
export const MESH_HYDRANT = 6
export const MESH_SPARK = 7
export const MESH_SMOKE = 8
export const MESH_TRACER = 9
export const MESH_ROAD = 10
export const MESH_SIDEWALK = 11
export const MESH_SAND = 12
export const MESH_OCEAN = 13
export const MESH_LAMP_POOL = 14
export const MESH_GRASS = 15
export const MESH_WATER = 16
export const MESH_PUDDLE = 17
export const MESH_ROCK = 18
export const MESH_SHRUB = 19
export const MESH_BENCH = 20
export const MESH_CLIFF = 21
export const MESH_SKID = 22

export const FLAG_EMISSIVE = 1
export const FLAG_SHINY = 2
export const FLAG_BRAKING = 4

export const INPUT_THROTTLE = 1
export const INPUT_BRAKE = 2
export const INPUT_LEFT = 4
export const INPUT_RIGHT = 8
export const INPUT_FIRE = 16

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
    lampsLit: number
    lampsBroken: number
    lampsRepairing: number
    hydrantsBroken: number
    benchesBroken: number
  }
  fx: {
    engineRpm: number
    tireSlip: number
    braking: boolean
    headlightIntensity: number
    camFov: number
    impactShake: number
  }
  sfx: {
    crashSeq: number
    shotSeq: number
    sparkSeq: number
    repairSeq: number
    hydrantRepairSeq: number
    benchRepairSeq: number
    lampDamageSeq: number
    lampBreakSeq: number
    benchBreakSeq: number
    curbScrapeSeq: number
    waterSeq: number
  }
  tick: number
  memoryBytes: number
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
  sim_write_instances: (handle: bigint, ptr: number, len: number) => number
  sim_write_telemetry: (handle: bigint, ptr: number, len: number) => number
  sim_write_player_telemetry: (handle: bigint, playerId: number, ptr: number, len: number) => number
  sim_write_snapshot: (handle: bigint, ptr: number, len: number) => number
  sim_apply_snapshot: (handle: bigint, ptr: number, len: number) => number
}

export class SimBridge {
  private readonly ex: BloodSimExports
  private readonly handle: bigint
  private instPtr = 0
  private instCapFloats = 0
  private readonly telPtr: number
  private readonly playerTelPtr: number
  private readonly snapPtr: number
  private readonly snapFloats: number
  private cachedBuffer: ArrayBufferLike | null = null
  private telView: Float32Array | null = null
  private playerTelView: Float32Array | null = null
  private snapView: Float32Array | null = null
  private instView: Float32Array | null = null
  private readonly emptyF32 = new Float32Array(0)
  private readonly instResult: { count: number; data: Float32Array } = { count: 0, data: new Float32Array(0) }
  private disposed = false

  private constructor(ex: BloodSimExports, handle: bigint) {
    this.ex = ex
    this.handle = handle
    this.telPtr = this.allocBytes(TELEMETRY_FLOATS * 4)
    this.playerTelPtr = this.allocBytes(PLAYER_TELEMETRY_FLOATS * 4)
    this.snapFloats = ex.sim_snapshot_floats() >>> 0
    if (this.snapFloats !== SNAPSHOT_FLOATS) {
      throw new Error(`Snapshot ABI mismatch: WASM=${this.snapFloats}, TS=${SNAPSHOT_FLOATS}`)
    }
    this.snapPtr = this.allocBytes(this.snapFloats * 4)
  }

  static async load(url = './sim.wasm', seed = 42): Promise<SimBridge> {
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
    return new SimBridge(ex, handle)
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
    this.telView = new Float32Array(buf, this.telPtr, TELEMETRY_FLOATS)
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
    let next = 512 * INSTANCE_STRIDE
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
    const got = this.ex.sim_write_telemetry(this.handle, this.telPtr, TELEMETRY_FLOATS) >>> 0
    if (got !== TELEMETRY_FLOATS) throw new Error(`sim_write_telemetry wrote ${got}, expected ${TELEMETRY_FLOATS}`)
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
    target.world.lampsLit = Math.round(buf[13])
    target.world.lampsBroken = Math.round(buf[14])
    target.world.lampsRepairing = Math.round(buf[15])
    target.fx.engineRpm = buf[16]
    target.fx.tireSlip = buf[17]
    target.fx.braking = buf[18] > 0.5
    target.fx.headlightIntensity = buf[19]
    target.fx.camFov = buf[20]
    target.sfx.crashSeq = Math.round(buf[21])
    target.sfx.shotSeq = Math.round(buf[22])
    target.sfx.sparkSeq = Math.round(buf[23])
    target.sfx.repairSeq = Math.round(buf[24])
    target.fx.impactShake = buf[25]
    target.world.hydrantsBroken = Math.round(buf[26])
    target.sfx.waterSeq = Math.round(buf[27])
    target.world.benchesBroken = Math.round(buf[28])
    target.sfx.hydrantRepairSeq = Math.round(buf[29])
    target.sfx.benchRepairSeq = Math.round(buf[30])
    target.sfx.lampDamageSeq = Math.round(buf[31])
    target.sfx.lampBreakSeq = Math.round(buf[32])
    target.sfx.benchBreakSeq = Math.round(buf[33])
    target.sfx.curbScrapeSeq = Math.round(buf[34])
    target.memoryBytes = this.ex.memory.buffer.byteLength
    return target
  }

  readTelemetry(): SimTelemetry {
    return this.readTelemetryInto({
      camera: { pos: [0, 0, 0], target: [0, 0, 0] },
      vehicle: { x: 0, y: 0, z: 0, yaw: 0, speed: 0 },
      world: { timeOfDay: 0, lampsLit: 0, lampsBroken: 0, lampsRepairing: 0, hydrantsBroken: 0, benchesBroken: 0 },
      fx: { engineRpm: 0, tireSlip: 0, braking: false, headlightIntensity: 0, camFov: 56, impactShake: 0 },
      sfx: {
        crashSeq: 0,
        shotSeq: 0,
        sparkSeq: 0,
        repairSeq: 0,
        hydrantRepairSeq: 0,
        benchRepairSeq: 0,
        lampDamageSeq: 0,
        lampBreakSeq: 0,
        benchBreakSeq: 0,
        curbScrapeSeq: 0,
        waterSeq: 0,
      },
      tick: 0,
      memoryBytes: 0,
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
    this.ex.blood_free(this.telPtr, TELEMETRY_FLOATS * 4)
    this.ex.blood_free(this.playerTelPtr, PLAYER_TELEMETRY_FLOATS * 4)
    this.ex.blood_free(this.snapPtr, this.snapFloats * 4)
    this.ex.sim_destroy(this.handle)
  }
}
