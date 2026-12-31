import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export const WT_SFX_LAMP_BREAK_SEQ = 33
export const WT_SFX_HYDRANT_BURST_SEQ = 34
export const WT_SFX_PROP_REPAIR_SEQ = 35
export const WT_SFX_FURNITURE_BREAK_SEQ = 37

export type BoulevardAudioEventKind =
  | 'lamp_break'
  | 'hydrant_burst'
  | 'prop_repair'
  | 'furniture_break'

export interface BoulevardAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    lampBreak: number
    hydrantBurst: number
    propRepair: number
    furnitureBreak: number
  }
}

// World telemetry offsets emitted by sim/game/world/snapshot.blood
// (BASE_TELEMETRY_FLOATS = 24 subtracted):
// wt[33] = sfx_lamp_break_seq      (slot 57)
// wt[34] = sfx_hydrant_burst_seq   (slot 58)
// wt[35] = sfx_prop_repair_seq     (slot 59)
// wt[37] = sfx_furniture_break_seq (slot 61)
const WT_MIN_LEN = 38

interface BoulevardSeqSnapshot {
  lampBreak: number
  hydrantBurst: number
  propRepair: number
  furnitureBreak: number
}

export class BoulevardAudio extends AudioSynthBase {
  private last: BoulevardSeqSnapshot = {
    lampBreak: 0,
    hydrantBurst: 0,
    propRepair: 0,
    furnitureBreak: 0,
  }
  private firedCounts: BoulevardSeqSnapshot = {
    lampBreak: 0,
    hydrantBurst: 0,
    propRepair: 0,
    furnitureBreak: 0,
  }

  private readCounters(wt: Float32Array): BoulevardSeqSnapshot {
    return {
      lampBreak: Math.round(wt[WT_SFX_LAMP_BREAK_SEQ]),
      hydrantBurst: Math.round(wt[WT_SFX_HYDRANT_BURST_SEQ]),
      propRepair: Math.round(wt[WT_SFX_PROP_REPAIR_SEQ]),
      furnitureBreak: Math.round(wt[WT_SFX_FURNITURE_BREAK_SEQ]),
    }
  }

  private processCounter(
    key: keyof BoulevardSeqSnapshot,
    nextVal: number,
    onAdvance: () => void,
  ): void {
    this.advanceSeqCounter(this.last, this.firedCounts, key, nextVal, onAdvance)
  }

  syncCounters(tel: SimTelemetry): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    this.last = this.readCounters(wt)
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    const next = this.readCounters(wt)
    if (skipDiscreteEvents) {
      this.last = next
      return
    }

    this.processCounter('lampBreak', next.lampBreak, () => this.playLampBreak())
    this.processCounter('hydrantBurst', next.hydrantBurst, () => this.playHydrantBurst())
    this.processCounter('propRepair', next.propRepair, () => this.playPropRepair())
    this.processCounter('furnitureBreak', next.furnitureBreak, () => this.playFurnitureBreak())
  }

  recordRemoteEvent(kind: BoulevardAudioEventKind): void {
    switch (kind) {
      case 'lamp_break':
        this.firedCounts.lampBreak++
        this.playLampBreak()
        break
      case 'hydrant_burst':
        this.firedCounts.hydrantBurst++
        this.playHydrantBurst()
        break
      case 'prop_repair':
        this.firedCounts.propRepair++
        this.playPropRepair()
        break
      case 'furniture_break':
        this.firedCounts.furnitureBreak++
        this.playFurnitureBreak()
        break
    }
  }

  playLampBreak(): void {
    // Glass globe shatter burst.
    this.scheduleNoise(0, 0.14, 'highpass', 3400, 0.16, 1.1)
    this.scheduleNoise(0.03, 0.22, 'bandpass', 5200, 0.11, 2.4)
    this.scheduleTone(0.01, 2850, 1420, 0.08, 'triangle', 0.05)
    // Hollow cast-metal pole clang.
    this.scheduleTone(0.02, 410, 145, 0.26, 'triangle', 0.13)
    this.scheduleTone(0.02, 890, 520, 0.18, 'sine', 0.06)
    // Short electrical arc buzz & crackle.
    this.scheduleTone(0.08, 120, 96, 0.19, 'sawtooth', 0.045)
    this.scheduleNoise(0.09, 0.15, 'bandpass', 2400, 0.075, 4.5)
  }

  playHydrantBurst(): void {
    // Cast-iron bonnet shear clunk.
    this.scheduleTone(0, 175, 48, 0.18, 'triangle', 0.18)
    this.scheduleNoise(0, 0.065, 'lowpass', 720, 0.14, 1.5)
    this.scheduleTone(0.025, 620, 290, 0.09, 'square', 0.035)
    // Pressurized water hiss and rushing plume.
    this.scheduleNoise(0.02, 0.55, 'bandpass', 1850, 0.15, 0.9)
    this.scheduleNoise(0.04, 0.72, 'highpass', 2600, 0.09, 0.7)
    this.scheduleNoise(0.05, 0.65, 'lowpass', 640, 0.11, 1.0)
  }

  playPropRepair(): void {
    // Subtle rising mechanical lock chime.
    this.scheduleNoise(0, 0.032, 'bandpass', 2600, 0.055, 3.6)
    this.scheduleTone(0.02, 440, 660, 0.12, 'sine', 0.055)
    this.scheduleTone(0.09, 660, 990, 0.16, 'triangle', 0.04)
  }

  playFurnitureBreak(): void {
    // Teak wood splinter snap + rubbed-bronze clang.
    this.scheduleNoise(0, 0.09, 'bandpass', 1400, 0.15, 1.3)
    this.scheduleTone(0.01, 240, 88, 0.16, 'triangle', 0.12)
    this.scheduleTone(0.025, 580, 260, 0.14, 'sine', 0.07)
  }

  getTelemetry(): BoulevardAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: {
        lampBreak: this.firedCounts.lampBreak,
        hydrantBurst: this.firedCounts.hydrantBurst,
        propRepair: this.firedCounts.propRepair,
        furnitureBreak: this.firedCounts.furnitureBreak,
      },
    }
  }
}
