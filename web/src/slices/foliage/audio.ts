import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

// World telemetry offsets (BASE_TELEMETRY_FLOATS = 24 subtracted):
// wt[65] = sfx_foliage_rustle_seq (slot 89)
// wt[66] = sfx_foliage_break_seq  (slot 90)
// wt[67] = sfx_rock_chip_seq      (slot 91)
// wt[68] = last_foliage_event_x   (slot 92)
// wt[69] = last_foliage_event_z   (slot 93)
export const WT_SFX_FOLIAGE_RUSTLE = 65
export const WT_SFX_FOLIAGE_BREAK = 66
export const WT_SFX_ROCK_CHIP = 67
export const WT_FOLIAGE_EVENT_X = 68
export const WT_FOLIAGE_EVENT_Z = 69
const WT_MIN_LEN = 70

export function readFoliageEventPos(tel: SimTelemetry): [number, number] {
  const wt = tel.worldTelemetry
  if (wt && wt.length >= WT_MIN_LEN) {
    const x = wt[WT_FOLIAGE_EVENT_X], z = wt[WT_FOLIAGE_EVENT_Z]
    if (Number.isFinite(x) && Number.isFinite(z) && (x !== 0 || z !== 0)) return [x, z]
  }
  return [tel.vehicle.x, tel.vehicle.z]
}

export type FoliageAudioEventKind = 'foliage_rustle' | 'foliage_break' | 'rock_chip'

export interface FoliageAudioCounts {
  rustle: number
  break: number
  rockChip: number
}

export interface FoliageAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: FoliageAudioCounts
  lastPan: number
  lastDistGain: number
}

export class FoliageAudio extends AudioSynthBase {
  private last: FoliageAudioCounts = { rustle: 0, break: 0, rockChip: 0 }
  private firedCounts: FoliageAudioCounts = { rustle: 0, break: 0, rockChip: 0 }
  private lastRustleSec = -1
  private lastBreakSec = -1
  private lastRockChipSec = -1
  private curTickSec = 0
  private variantIdx = 0
  private listenerX = 0
  private listenerZ = 0
  private rightX = 1
  private rightZ = 0
  private lastPan = 0
  private lastDistGain = 1

  setListener(camX: number, camZ: number, rightX: number, rightZ: number): void {
    const len = Math.hypot(rightX, rightZ) || 1
    this.listenerX = camX
    this.listenerZ = camZ
    this.rightX = rightX / len
    this.rightZ = rightZ / len
  }

  private spatialParams(ex: number, ez: number): { gain: number; pan: number } {
    const dx = ex - this.listenerX
    const dz = ez - this.listenerZ
    const dist = Math.hypot(dx, dz)
    const fade = Math.max(0, 1.0 - dist / 48)
    const gain = fade <= 0 ? 0 : Math.min(1.0, fade / (1.0 + dist * 0.085))
    const pan = Math.max(-0.85, Math.min(0.85, (dx * this.rightX + dz * this.rightZ) / Math.max(2.2, dist)))
    this.lastPan = pan
    this.lastDistGain = gain
    return { gain, pan }
  }

  private nextPitch(): number {
    this.variantIdx = (this.variantIdx + 1) % 5
    return 0.90 + this.variantIdx * 0.055
  }

  private readCounters(wt: Float32Array): FoliageAudioCounts {
    return {
      rustle: Math.round(wt[WT_SFX_FOLIAGE_RUSTLE]),
      break: Math.round(wt[WT_SFX_FOLIAGE_BREAK]),
      rockChip: Math.round(wt[WT_SFX_ROCK_CHIP]),
    }
  }

  syncCounters(tel: SimTelemetry): void {
    this.curTickSec = tel.tick * 0.016
    this.lastRustleSec = -1
    this.lastBreakSec = -1
    this.lastRockChipSec = -1
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    this.last = this.readCounters(wt)
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    this.curTickSec = tel.tick * 0.016
    if (this.curTickSec < this.lastRustleSec) this.lastRustleSec = -1
    if (this.curTickSec < this.lastBreakSec) this.lastBreakSec = -1
    if (this.curTickSec < this.lastRockChipSec) this.lastRockChipSec = -1
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    const next = this.readCounters(wt)
    if (skipDiscreteEvents) {
      this.last = next
      return
    }
    const brkGain = Math.abs(tel.vehicle.speed) > 4.5 ? 1.15 : 0.92
    const [ex, ez] = readFoliageEventPos(tel)
    this.advanceSeqCounter(this.last, this.firedCounts, 'rustle', next.rustle, () => {
      const sp = this.spatialParams(ex, ez)
      this.playRustle(sp.gain, sp.pan)
    })
    this.advanceSeqCounter(this.last, this.firedCounts, 'break', next.break, () => {
      const sp = this.spatialParams(ex, ez)
      this.playBreak(brkGain * sp.gain, sp.pan)
    })
    this.advanceSeqCounter(this.last, this.firedCounts, 'rockChip', next.rockChip, () => {
      const sp = this.spatialParams(ex, ez)
      this.playRockChip(sp.gain, sp.pan)
    })
  }

  recordRemoteEvent(kind: FoliageAudioEventKind, ex?: number, ez?: number): void {
    const sp = typeof ex === 'number' && typeof ez === 'number' && Number.isFinite(ex) && Number.isFinite(ez)
      ? this.spatialParams(ex, ez)
      : { gain: 1.0, pan: 0 }
    if (kind === 'foliage_rustle') {
      this.firedCounts.rustle++
      this.playRustle(sp.gain, sp.pan)
    } else if (kind === 'foliage_break') {
      this.firedCounts.break++
      this.playBreak(sp.gain, sp.pan)
    } else if (kind === 'rock_chip') {
      this.firedCounts.rockChip++
      this.playRockChip(sp.gain, sp.pan)
    }
  }

  playRustle(gainScale = 1.0, pan = 0): void {
    if (gainScale <= 0.005 || (this.curTickSec > 0 && this.curTickSec - this.lastRustleSec < 0.14)) return
    this.lastRustleSec = this.curTickSec
    const p = this.nextPitch()
    const g = Math.min(1.2, gainScale)
    // Crisp layered leaf-brush bandpass noise burst with subtle pitch, Q & stereo pan.
    this.scheduleNoise(0, 0.14, 'bandpass', Math.round(2400 * p), 0.08 * g, 1.6 + (this.variantIdx % 3) * 0.3, pan)
    this.scheduleNoise(0.05, 0.16, 'bandpass', Math.round(3600 * p), 0.06 * g, 2.0 + (this.variantIdx % 2) * 0.4, pan)
  }

  playBreak(gainScale = 1.0, pan = 0): void {
    if (gainScale <= 0.005 || (this.curTickSec > 0 && this.curTickSec - this.lastBreakSec < 0.08)) return
    this.lastBreakSec = this.curTickSec
    const p = this.nextPitch()
    const g = Math.min(1.2, gainScale)
    // Low-end crush thump + branch snap + lush foliage tear & scatter.
    this.scheduleTone(0, 110 * p, 48, 0.09, 'triangle', 0.16 * g, pan)
    this.scheduleTone(0, 460 * p, 140, 0.07, 'triangle', 0.14 * g, pan)
    this.scheduleNoise(0.01, 0.24, 'bandpass', Math.round(1800 * p), 0.15 * g, 1.3, pan)
    this.scheduleNoise(0.06, 0.28, 'highpass', Math.round(2800 * p), 0.09 * g, 1.5, pan)
  }

  playRockChip(gainScale = 1.0, pan = 0): void {
    if (gainScale <= 0.005 || (this.curTickSec > 0 && this.curTickSec - this.lastRockChipSec < 0.11)) return
    this.lastRockChipSec = this.curTickSec
    const p = this.nextPitch()
    const g = Math.min(1.2, gainScale)
    // Dry coastal limestone ricochet tick + mineral clack + stony grit tail.
    this.scheduleTone(0, 2900 * p, 1180, 0.06, 'sine', 0.10 * g, pan)
    this.scheduleNoise(0, 0.03, 'bandpass', Math.round(1450 * p), 0.11 * g, 2.2, pan)
    this.scheduleNoise(0, 0.08, 'highpass', Math.round(4200 * p), 0.09 * g, 2.6, pan)
  }

  getTelemetry(): FoliageAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: { ...this.firedCounts },
      lastPan: this.lastPan,
      lastDistGain: this.lastDistGain,
    }
  }
}
