import type * as THREE from 'three'
import type { CanvasStats } from '../engine/canvas-stats'
import type { NetMode, NetStatus, P2PNet } from '../engine/net'
import type { QualityTier, RenderMode } from '../engine/renderer-core'
import type { PlayerState, SimBridge, SimTelemetry } from '../engine/wasm'
import type { AudioTelemetry, SandboxAudio } from '../slices/sandbox/audio'

export interface DebugTelemetry extends SimTelemetry {
  quality: QualityTier
  renderMode: RenderMode
  instanceCount: number
  drawCalls: number
  triangles: number
  textureVramMB: number
}

export interface LookDevSubject {
  label: string
  center: [number, number, number]
  halfExtents: [number, number, number]
  groundExtent: number
  minClayLuma?: number
  minRoughnessStdDev?: number
}

export interface LookDevShotDescriptor {
  pos: [number, number, number]
  target: [number, number, number]
  timeOfDay: number
  fov?: number
}

export interface LookDevShots {
  hero: LookDevShotDescriptor
  chase: LookDevShotDescriptor
  overview: LookDevShotDescriptor
  closeup: LookDevShotDescriptor
  night: LookDevShotDescriptor
}

export interface CharacterAudioTelemetry {
  footstep: number
  jump: number
  land: number
  carDoor: number
  carEnter: number
  carExit: number
}

export interface InteractionAudioTelemetry {
  pistolShot: number
  rifleShot: number
  meleeSwing: number
  reload: number
  lockTick: number
  doorBreach: number
  pickup: number
}

export interface BoulevardAudioCounts {
  lampBreak: number
  hydrantBurst: number
  propRepair: number
  furnitureBreak: number
}

export interface FuelAudioCounts {
  pumpExplode: number
  refuel: number
  registerRob: number
  alarm: number
}

export interface SkylineAudioCounts {
  billboardShatter: number
  atmHack: number
  skylineRepair: number
  shopDoor: number
  shopDoorOpen?: number
  shopDoorClose?: number
  shopRegister: number
  shopJukebox: number
  shopMarquee: number
  aptDoor: number
  aptDoorOpen?: number
  aptDoorClose?: number
  aptIntercom: number
  aptMailbox: number
  aptSconce: number
  lastPan?: number
  lastDistGain?: number
  jukeLoopActive?: boolean
  jukeLoopSteps?: number
}

export interface TrafficAudioCounts {
  horn: number
  siren: number
  hijack: number
  disable: number
}

export interface FoliageAudioCounts {
  rustle: number
  break: number
  rockChip: number
  lastPan?: number
  lastDistGain?: number
}

export interface DebugAudioTelemetry extends AudioTelemetry {
  character?: CharacterAudioTelemetry
  interactions?: InteractionAudioTelemetry
  boulevard?: BoulevardAudioCounts
  fuel?: FuelAudioCounts
  skyline?: SkylineAudioCounts
  traffic?: TrafficAudioCounts
  foliage?: FoliageAudioCounts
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
  setCamera: (pos: [number, number, number], target: [number, number, number], fov?: number) => DebugTelemetry
  useChaseCamera: () => DebugTelemetry
  getTelemetry: () => DebugTelemetry
  getAudioTelemetry: () => DebugAudioTelemetry
  getPlayers: () => PlayerState[]
  getNetStatus: () => NetStatus
  getLookDevSubject: () => LookDevSubject
  getLookDevShots: () => LookDevShots
  sampleCanvasStats: () => CanvasStats
  projectWorldPoint: (x: number, y: number, z: number) => {
    ndcX: number
    ndcY: number
    ndcZ: number
    inFront: boolean
    inFrame: boolean
  }
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugApi
  }
}

export interface KeyboardControlsOptions {
  mode: NetMode
  canvas?: HTMLElement | null
  onUnlockAudio: () => void
  onReset: () => void
  onCycleTime: () => void
  onToggleMute: () => void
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
  getCharacterAudioTelemetry?: () => CharacterAudioTelemetry
  getInteractionAudioTelemetry?: () => InteractionAudioTelemetry
  getBoulevardAudioTelemetry?: () => BoulevardAudioCounts
  getFuelAudioTelemetry?: () => FuelAudioCounts
  getSkylineAudioTelemetry?: () => SkylineAudioCounts
  getTrafficAudioTelemetry?: () => TrafficAudioCounts
  getFoliageAudioTelemetry?: () => FoliageAudioCounts
  onStepTelemetry?: (tel: SimTelemetry) => void
  applyQuality: (tier: QualityTier) => void
  setPaused: (paused: boolean) => void
  setForcedInput: (bits: number | null) => void
  setManualCamera: (manual: boolean) => void
  doReset: (seed?: number) => void
  renderFrame: () => void
  snapshotTelemetry: () => DebugTelemetry
}
