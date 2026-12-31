import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export const WT_SKYLINE_BROKEN_LIGHTS = 48
export const WT_SKYLINE_ATM_CD = 49
export const WT_SKYLINE_ATM_HACKS = 50
export const WT_SFX_BILLBOARD_SHATTER = 51
export const WT_SFX_ATM_HACK = 52
export const WT_SFX_SKYLINE_REPAIR = 53

const WT_MIN_LEN = 54

export type SkylineAudioEventKind =
  | 'billboard_shatter'
  | 'atm_hack'
  | 'skyline_repair'

export interface SkylineAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    billboardShatter: number
    atmHack: number
    skylineRepair: number
  }
}

interface SkylineSeqSnapshot {
  billboardShatter: number
  atmHack: number
  skylineRepair: number
}

export class SkylineAudio extends AudioSynthBase {
  private last: SkylineSeqSnapshot = { billboardShatter: 0, atmHack: 0, skylineRepair: 0 }
  private firedCounts: SkylineSeqSnapshot = { billboardShatter: 0, atmHack: 0, skylineRepair: 0 }

  private readCounters(wt: Float32Array): SkylineSeqSnapshot {
    return {
      billboardShatter: Math.round(wt[WT_SFX_BILLBOARD_SHATTER]),
      atmHack: Math.round(wt[WT_SFX_ATM_HACK]),
      skylineRepair: Math.round(wt[WT_SFX_SKYLINE_REPAIR]),
    }
  }

  private processCounter(key: keyof SkylineSeqSnapshot, nextVal: number, onAdvance: () => void): void {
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
    this.processCounter('billboardShatter', next.billboardShatter, () => this.playBillboardShatter())
    this.processCounter('atmHack', next.atmHack, () => this.playAtmHack())
    this.processCounter('skylineRepair', next.skylineRepair, () => this.playSkylineRepair())
  }

  recordRemoteEvent(kind: SkylineAudioEventKind): void {
    switch (kind) {
      case 'billboard_shatter': this.firedCounts.billboardShatter++; this.playBillboardShatter(); break
      case 'atm_hack': this.firedCounts.atmHack++; this.playAtmHack(); break
      case 'skyline_repair': this.firedCounts.skylineRepair++; this.playSkylineRepair(); break
    }
  }

  playBillboardShatter(): void {
    // Electric pop + bright glass shatter shards.
    this.scheduleTone(0, 260, 58, 0.14, 'sawtooth', 0.16)
    this.scheduleNoise(0, 0.12, 'bandpass', 1800, 0.18, 2.2)
    this.scheduleNoise(0.03, 0.38, 'highpass', 3600, 0.15, 1.1)
    this.scheduleTone(0.05, 3120, 2480, 0.12, 'triangle', 0.05)
    this.scheduleTone(0.11, 2740, 1980, 0.16, 'sine', 0.04)
  }

  playAtmHack(): void {
    // Rapid keypad chirps + cash dispense chime.
    this.scheduleTone(0, 980, 980, 0.05, 'square', 0.05)
    this.scheduleTone(0.07, 1320, 1320, 0.05, 'square', 0.05)
    this.scheduleTone(0.14, 1560, 1560, 0.06, 'square', 0.05)
    this.scheduleNoise(0.22, 0.14, 'bandpass', 2400, 0.06, 1.8)
    this.scheduleTone(0.26, 880, 880, 0.20, 'sine', 0.09)
    this.scheduleTone(0.35, 1318, 1318, 0.30, 'triangle', 0.08)
  }

  playSkylineRepair(): void {
    // Soft ballast power-on hum.
    this.scheduleTone(0, 140, 280, 0.38, 'sine', 0.05)
    this.scheduleTone(0.06, 280, 420, 0.32, 'triangle', 0.03)
  }

  getTelemetry(): SkylineAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: { ...this.firedCounts },
    }
  }
}
