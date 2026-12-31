import { AudioSynthBase, type EngineSkidLoop } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export type AudioEventKind = 'wall_bump' | 'reset'

export interface AudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    wallBump: number
    reset: number
    tireSlipFrames: number
  }
}

export class SandboxAudio extends AudioSynthBase {
  private vehicleVoice: EngineSkidLoop | null = null
  private lastWallBumpSeq = 0
  private lastResetSeq = 0
  private lastTireSlipFrames = 0
  private firedCounts = {
    wallBump: 0,
    reset: 0,
    tireSlipFrames: 0,
  }

  protected override onContextCreated(ctx: AudioContext): void {
    this.vehicleVoice = this.createEngineSkidLoop(ctx)
  }

  syncCounters(tel: SimTelemetry): void {
    this.lastWallBumpSeq = tel.sfx.wallBumpSeq
    this.lastResetSeq = tel.sfx.resetSeq
    this.lastTireSlipFrames = tel.sfx.tireSlipFrames
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    if (skipDiscreteEvents) {
      this.lastWallBumpSeq = tel.sfx.wallBumpSeq
      this.lastResetSeq = tel.sfx.resetSeq
    } else {
      if (tel.sfx.wallBumpSeq > this.lastWallBumpSeq) {
        this.firedCounts.wallBump += tel.sfx.wallBumpSeq - this.lastWallBumpSeq
        this.lastWallBumpSeq = tel.sfx.wallBumpSeq
        this.playWallBump()
      } else if (tel.sfx.wallBumpSeq < this.lastWallBumpSeq) {
        this.lastWallBumpSeq = tel.sfx.wallBumpSeq
      }

      if (tel.sfx.resetSeq > this.lastResetSeq) {
        this.firedCounts.reset += tel.sfx.resetSeq - this.lastResetSeq
        this.lastResetSeq = tel.sfx.resetSeq
        this.playResetChime()
      } else if (tel.sfx.resetSeq < this.lastResetSeq) {
        this.lastResetSeq = tel.sfx.resetSeq
      }
    }

    if (tel.sfx.tireSlipFrames > this.lastTireSlipFrames) {
      this.firedCounts.tireSlipFrames += tel.sfx.tireSlipFrames - this.lastTireSlipFrames
      this.lastTireSlipFrames = tel.sfx.tireSlipFrames
    } else if (tel.sfx.tireSlipFrames < this.lastTireSlipFrames) {
      this.lastTireSlipFrames = tel.sfx.tireSlipFrames
    }
    this.vehicleVoice?.update(tel.fx.engineRpm, tel.fx.tireSlip, this.isMuted())
  }

  recordRemoteEvent(kind: AudioEventKind): void {
    if (kind === 'wall_bump') {
      this.firedCounts.wallBump++
      this.playWallBump()
    } else if (kind === 'reset') {
      this.firedCounts.reset++
      this.playResetChime()
    }
  }

  playWallBump(): void {
    this.playNoiseBurst(0.20, 620, 0.20)
    this.playToneSweep(135, 38, 0.22, 'sawtooth', 0.16)
  }

  playResetChime(): void {
    this.playChime(520, 780, 1040)
  }

  getTelemetry(): AudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: {
        wallBump: this.firedCounts.wallBump,
        reset: this.firedCounts.reset,
        tireSlipFrames: this.firedCounts.tireSlipFrames,
      },
    }
  }

  override dispose(): void {
    this.vehicleVoice = null
    super.dispose()
  }
}
