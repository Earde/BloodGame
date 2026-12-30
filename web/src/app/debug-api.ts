import type { CanvasStats } from '../engine/canvas-stats'
import type { NetStatus } from '../engine/net'
import type { QualityTier, RenderMode } from '../engine/renderer-core'
import type { PlayerState, SimTelemetry } from '../engine/wasm'
import type { AudioTelemetry } from '../slices/sandbox/audio'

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
