import type * as THREE from 'three'
import { INPUT_BRAKE, INPUT_LEFT, INPUT_RIGHT, INPUT_THROTTLE } from '../engine/abi'
import { sampleCanvasStats, type CanvasStats } from '../engine/canvas-stats'
import type { NetMode, NetStatus, P2PNet } from '../engine/net'
import type { QualityTier, RenderMode } from '../engine/renderer-core'
import type { PlayerState, SimBridge, SimTelemetry } from '../engine/wasm'
import type { AudioTelemetry, SandboxAudio } from '../slices/sandbox/audio'
import { isQualityTier } from './hud'

export const TIME_PRESETS = [13.0, 17.6, 18.6, 21.5] as const

export interface DebugTelemetry extends SimTelemetry {
  quality: QualityTier
  renderMode: RenderMode
  instanceCount: number
  drawCalls: number
  triangles: number
  textureVramMB: number
}

export interface GameDebugApi {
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
  sampleCanvasStats: () => CanvasStats
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugApi
  }
}

export function createWorkerTicker(intervalMs: number, onTick: () => void): () => void {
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

export interface KeyboardControlsOptions {
  mode: NetMode
  onUnlockAudio: () => void
  onReset: () => void
  onCycleTime: () => void
  onToggleMute: () => void
}

export function bindKeyboardControls(opts: KeyboardControlsOptions): {
  readInputBits: () => number
  dispose: () => void
} {
  const pressedKeys = new Set<string>()
  const onKeyDown = (e: KeyboardEvent) => {
    opts.onUnlockAudio()
    const k = e.key.toLowerCase()
    pressedKeys.add(k)
    if (k === 'r' && opts.mode !== 'client') opts.onReset()
    else if (k === 't' && opts.mode !== 'client') opts.onCycleTime()
    else if (k === 'm') opts.onToggleMute()
  }
  const onKeyUp = (e: KeyboardEvent) => pressedKeys.delete(e.key.toLowerCase())
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  return {
    readInputBits: () => {
      let bits = 0
      if (pressedKeys.has('w') || pressedKeys.has('arrowup')) bits |= INPUT_THROTTLE
      if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) bits |= INPUT_BRAKE
      if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) bits |= INPUT_LEFT
      if (pressedKeys.has('d') || pressedKeys.has('arrowright')) bits |= INPUT_RIGHT
      return bits
    },
    dispose: () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    },
  }
}

export interface InstallDebugApiOptions {
  mode: NetMode
  renderer: THREE.WebGLRenderer
  camera: THREE.PerspectiveCamera
  sim: SimBridge
  net: P2PNet
  audio: SandboxAudio
  pipeline: {
    setRenderMode: (mode: RenderMode) => void
    setCalibrationRig: (visible: boolean, x?: number, y?: number, z?: number) => void
  }
  tmpTel: SimTelemetry
  getQuality: () => QualityTier
  applyQuality: (tier: QualityTier) => void
  setPaused: (paused: boolean) => void
  setForcedInput: (bits: number | null) => void
  setManualCamera: (manual: boolean) => void
  doReset: (seed?: number) => void
  renderFrame: () => void
  snapshotTelemetry: () => DebugTelemetry
}

export function installDebugApi(opts: InstallDebugApiOptions): void {
  const { mode, renderer, camera, sim, net, audio, pipeline, tmpTel, renderFrame, snapshotTelemetry } = opts
  window.__GAME_DEBUG__ = {
    ready: true,
    setPaused: (next) => opts.setPaused(next),
    setInput: (bits) => opts.setForcedInput(bits),
    setTimeOfDay(hours) {
      sim.setTimeOfDay(hours)
      if (mode === 'host') {
        net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: hours })
        net.broadcastSnapshot(sim.writeSnapshotBytes())
      }
      renderFrame()
      return snapshotTelemetry()
    },
    setQuality(tier) {
      if (isQualityTier(tier)) opts.applyQuality(tier)
      renderFrame()
      return snapshotTelemetry()
    },
    getQuality: opts.getQuality,
    setRenderMode(nextMode) { pipeline.setRenderMode(nextMode); renderFrame(); return snapshotTelemetry() },
    setCalibrationRig(visible, x, y, z) { pipeline.setCalibrationRig(visible, x, y, z); renderFrame(); return snapshotTelemetry() },
    addPlayer(playerId) { sim.addPlayer(playerId); renderFrame(); return snapshotTelemetry() },
    removePlayer(playerId) { sim.removePlayer(playerId); renderFrame(); return snapshotTelemetry() },
    reset(seed = 42) { opts.doReset(seed); return snapshotTelemetry() },
    stepTicks(bits, count, dtMs = 16) {
      for (let i = 0; i < count; i++) {
        sim.step(bits, dtMs)
        sim.readTelemetryInto(tmpTel)
        audio.updateFromTelemetry(tmpTel, mode === 'client')
      }
      renderFrame()
      return snapshotTelemetry()
    },
    setCamera(pos, target) {
      opts.setManualCamera(true)
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(target[0], target[1], target[2])
      renderFrame()
      return snapshotTelemetry()
    },
    useChaseCamera() { opts.setManualCamera(false); renderFrame(); return snapshotTelemetry() },
    getTelemetry: snapshotTelemetry,
    getAudioTelemetry: () => audio.getTelemetry(),
    getPlayers: () => sim.readAllPlayers(),
    getNetStatus: () => net.getStatus(),
    sampleCanvasStats: () => sampleCanvasStats(renderer),
  }
}
