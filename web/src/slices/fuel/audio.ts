import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export const WT_FUEL_BROKEN_PUMPS = 38
export const WT_FUEL_FIREBALLS = 39
export const WT_FUEL_CASH = 40
export const WT_FUEL_WANTED = 41
export const WT_FUEL_DOOR_OPEN = 42
export const WT_FUEL_REGISTER_LOOTED = 43
export const WT_SFX_PUMP_EXPLODE_SEQ = 44
export const WT_SFX_REFUEL_SEQ = 45
export const WT_SFX_REGISTER_ROB_SEQ = 46
export const WT_SFX_ALARM_SEQ = 47

const WT_MIN_LEN = 48

export type FuelAudioEventKind =
  | 'pump_explode'
  | 'refuel'
  | 'register_rob'
  | 'alarm'

export interface FuelAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    pumpExplode: number
    refuel: number
    registerRob: number
    alarm: number
  }
}

interface FuelSeqSnapshot {
  pumpExplode: number
  refuel: number
  registerRob: number
  alarm: number
}

export class FuelAudio extends AudioSynthBase {
  private last: FuelSeqSnapshot = { pumpExplode: 0, refuel: 0, registerRob: 0, alarm: 0 }
  private firedCounts: FuelSeqSnapshot = { pumpExplode: 0, refuel: 0, registerRob: 0, alarm: 0 }

  private readCounters(wt: Float32Array): FuelSeqSnapshot {
    return {
      pumpExplode: Math.round(wt[WT_SFX_PUMP_EXPLODE_SEQ]),
      refuel: Math.round(wt[WT_SFX_REFUEL_SEQ]),
      registerRob: Math.round(wt[WT_SFX_REGISTER_ROB_SEQ]),
      alarm: Math.round(wt[WT_SFX_ALARM_SEQ]),
    }
  }

  private processCounter(key: keyof FuelSeqSnapshot, nextVal: number, onAdvance: () => void): void {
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
    this.processCounter('pumpExplode', next.pumpExplode, () => this.playPumpExplode())
    this.processCounter('refuel', next.refuel, () => this.playRefuel())
    this.processCounter('registerRob', next.registerRob, () => this.playRegisterRob())
    this.processCounter('alarm', next.alarm, () => this.playAlarm())
  }

  recordRemoteEvent(kind: FuelAudioEventKind): void {
    switch (kind) {
      case 'pump_explode': this.firedCounts.pumpExplode++; this.playPumpExplode(); break
      case 'refuel': this.firedCounts.refuel++; this.playRefuel(); break
      case 'register_rob': this.firedCounts.registerRob++; this.playRegisterRob(); break
      case 'alarm': this.firedCounts.alarm++; this.playAlarm(); break
    }
  }

  playPumpExplode(): void {
    this.scheduleTone(0, 120, 32, 0.72, 'sawtooth', 0.24)
    this.scheduleNoise(0, 0.95, 'lowpass', 920, 0.28, 0.8)
    this.scheduleNoise(0.05, 0.65, 'bandpass', 2400, 0.14, 1.4)
  }

  playRefuel(): void {
    this.scheduleNoise(0, 0.28, 'bandpass', 2800, 0.08, 2.0)
    this.scheduleTone(0.08, 660, 880, 0.14, 'triangle', 0.08)
    this.scheduleTone(0.18, 880, 1175, 0.22, 'sine', 0.07)
  }

  playRegisterRob(): void {
    // Classic mechanical register bell cha-ching.
    this.scheduleNoise(0, 0.09, 'highpass', 3200, 0.09, 1.2)
    this.scheduleTone(0.02, 1760, 1760, 0.22, 'sine', 0.11)
    this.scheduleTone(0.09, 2637, 2637, 0.34, 'sine', 0.09)
  }

  playAlarm(): void {
    this.scheduleTone(0, 840, 1120, 0.22, 'square', 0.05)
    this.scheduleTone(0.24, 1120, 840, 0.22, 'square', 0.05)
  }

  getTelemetry(): FuelAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: { ...this.firedCounts },
    }
  }
}
