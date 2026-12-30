export const INSTANCE_STRIDE = 12
export const TELEMETRY_FLOATS = 12
export const MAX_PLAYERS = 8
export const SNAPSHOT_FLOATS = 52
export const PLAYER_TELEMETRY_FLOATS = 6

export const MESH_BOX = 0
export const MESH_WHEEL = 1
export const MESH_CAR = 2

export const FLAG_EMISSIVE = 1
export const FLAG_SHINY = 2

export const INPUT_THROTTLE = 1
export const INPUT_BRAKE = 2
export const INPUT_LEFT = 4
export const INPUT_RIGHT = 8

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
  camera: {
    pos: [number, number, number]
    target: [number, number, number]
  }
  vehicle: {
    x: number
    y: number
    z: number
    yaw: number
    speed: number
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
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${url}: ${resp.status} ${resp.statusText}`)
    }
    const bytes = await resp.arrayBuffer()
    const { module, instance } = await WebAssembly.instantiate(bytes, {})
    const imports = WebAssembly.Module.imports(module)
    if (imports.length > 0) {
      throw new Error(`Unexpected WASM host imports: ${imports.map((i) => `${i.module}.${i.name}`).join(', ')}`)
    }
    const ex = instance.exports as unknown as BloodSimExports
    if (typeof ex.__wasm_call_ctors === 'function') {
      ex.__wasm_call_ctors()
    }
    const handle = ex.sim_create(seed >>> 0)
    if (handle === 0n) {
      throw new Error('sim_create returned null handle (0n)')
    }
    return new SimBridge(ex, handle)
  }

  private allocBytes(byteLength: number): number {
    const ptr = this.ex.blood_alloc(byteLength, 16) >>> 0
    if (ptr === 0) {
      throw new Error(`blood_alloc failed for ${byteLength} bytes`)
    }
    return ptr
  }

  private ensureInstanceScratch(floatCount: number): void {
    if (floatCount <= this.instCapFloats) return
    if (this.instPtr !== 0) {
      this.ex.blood_free(this.instPtr, this.instCapFloats * 4)
      this.instPtr = 0
      this.instCapFloats = 0
    }
    let next = 256 * INSTANCE_STRIDE
    while (next < floatCount) next *= 2
    this.instPtr = this.allocBytes(next * 4)
    this.instCapFloats = next
  }

  reset(seed = 42): void {
    if (this.disposed) return
    const ok = this.ex.sim_reset(this.handle, seed >>> 0) >>> 0
    if (ok !== 1) throw new Error('sim_reset failed')
  }

  setLocalPlayer(playerId: number): void {
    if (this.disposed) return
    const ok = this.ex.sim_set_local_player(this.handle, playerId >>> 0) >>> 0
    if (ok !== 1) throw new Error(`sim_set_local_player(${playerId}) failed`)
  }

  addPlayer(playerId: number): void {
    if (this.disposed) return
    const ok = this.ex.sim_add_player(this.handle, playerId >>> 0) >>> 0
    if (ok !== 1) throw new Error(`sim_add_player(${playerId}) failed`)
  }

  removePlayer(playerId: number): void {
    if (this.disposed) return
    const ok = this.ex.sim_remove_player(this.handle, playerId >>> 0) >>> 0
    if (ok !== 1) throw new Error(`sim_remove_player(${playerId}) failed`)
  }

  setPlayerInput(playerId: number, inputBits: number): void {
    if (this.disposed) return
    const ok = this.ex.sim_set_player_input(this.handle, playerId >>> 0, inputBits >>> 0) >>> 0
    if (ok !== 1) throw new Error(`sim_set_player_input(${playerId}) failed`)
  }

  step(inputBits: number, dtMs = 16): void {
    if (this.disposed) return
    const ok = this.ex.sim_step(this.handle, inputBits >>> 0, dtMs >>> 0) >>> 0
    if (ok !== 1) throw new Error('sim_step failed')
  }

  stepWorld(dtMs = 16): void {
    if (this.disposed) return
    const ok = this.ex.sim_step_world(this.handle, dtMs >>> 0) >>> 0
    if (ok !== 1) throw new Error('sim_step_world failed')
  }

  /** Returns a standalone binary copy (208 bytes) safe to transmit over WebRTC DataChannel. */
  writeSnapshotBytes(): ArrayBuffer {
    if (this.disposed) return new ArrayBuffer(0)
    const got = this.ex.sim_write_snapshot(this.handle, this.snapPtr, this.snapFloats) >>> 0
    if (got !== this.snapFloats) {
      throw new Error(`sim_write_snapshot wrote ${got}, expected ${this.snapFloats}`)
    }
    const view = new Float32Array(this.ex.memory.buffer, this.snapPtr, this.snapFloats)
    return view.slice().buffer
  }

  applySnapshot(floats: Float32Array): boolean {
    if (this.disposed || floats.length < this.snapFloats) return false
    const dst = new Float32Array(this.ex.memory.buffer, this.snapPtr, this.snapFloats)
    dst.set(floats.subarray(0, this.snapFloats))
    const ok = this.ex.sim_apply_snapshot(this.handle, this.snapPtr, this.snapFloats) >>> 0
    return ok === 1
  }

  readAllPlayers(): PlayerState[] {
    const out: PlayerState[] = []
    if (this.disposed) return out
    for (let id = 0; id < MAX_PLAYERS; id++) {
      const got = this.ex.sim_write_player_telemetry(this.handle, id, this.playerTelPtr, PLAYER_TELEMETRY_FLOATS) >>> 0
      if (got !== PLAYER_TELEMETRY_FLOATS) continue
      const buf = new Float32Array(this.ex.memory.buffer, this.playerTelPtr, PLAYER_TELEMETRY_FLOATS)
      out.push({
        id,
        active: buf[0] > 0.5,
        x: buf[1],
        y: buf[2],
        z: buf[3],
        yaw: buf[4],
        speed: buf[5],
      })
    }
    return out
  }

  /**
   * Copies packed instances into WASM scratch memory and returns a live view into
   * `memory.buffer`. The view is valid until the next call that can grow WASM memory.
   */
  readInstances(): { count: number; data: Float32Array } {
    if (this.disposed) return { count: 0, data: new Float32Array(0) }
    const count = this.ex.sim_instance_count(this.handle) >>> 0
    const floatCount = count * INSTANCE_STRIDE
    if (count === 0) return { count: 0, data: new Float32Array(0) }
    this.ensureInstanceScratch(floatCount)
    const copied = this.ex.sim_write_instances(this.handle, this.instPtr, this.instCapFloats) >>> 0
    if (copied !== count) {
      throw new Error(`sim_write_instances copied ${copied}, expected ${count}`)
    }
    const data = new Float32Array(this.ex.memory.buffer, this.instPtr, copied * INSTANCE_STRIDE)
    return { count: copied, data }
  }

  readTelemetry(): SimTelemetry {
    const got = this.ex.sim_write_telemetry(this.handle, this.telPtr, TELEMETRY_FLOATS) >>> 0
    if (got !== TELEMETRY_FLOATS) {
      throw new Error(`sim_write_telemetry wrote ${got}, expected ${TELEMETRY_FLOATS}`)
    }
    const buf = new Float32Array(this.ex.memory.buffer, this.telPtr, TELEMETRY_FLOATS)
    return {
      camera: {
        pos: [buf[0], buf[1], buf[2]],
        target: [buf[3], buf[4], buf[5]],
      },
      vehicle: {
        x: buf[6],
        y: buf[7],
        z: buf[8],
        yaw: buf[9],
        speed: buf[10],
      },
      tick: Math.round(buf[11]),
      memoryBytes: this.ex.memory.buffer.byteLength,
    }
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
