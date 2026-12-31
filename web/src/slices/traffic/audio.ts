import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export const WT_TRAFFIC_ACTIVE = 54
export const WT_VCPD_PURSUIT = 55
export const WT_TRAFFIC_DISABLED = 56
export const WT_TRAFFIC_HIJACKS = 57
export const WT_SFX_TRAFFIC_HORN = 58
export const WT_SFX_TRAFFIC_SIREN = 59
export const WT_SFX_TRAFFIC_HIJACK = 60
export const WT_SFX_TRAFFIC_DISABLE = 61

const WT_MIN_LEN = 62

export type TrafficAudioEventKind =
  | 'traffic_horn'
  | 'traffic_siren'
  | 'traffic_hijack'
  | 'traffic_disable'

export interface TrafficAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    horn: number
    siren: number
    hijack: number
    disable: number
  }
}

interface TrafficSeqSnapshot {
  horn: number
  siren: number
  hijack: number
  disable: number
}

export class TrafficAudio extends AudioSynthBase {
  private last: TrafficSeqSnapshot = { horn: 0, siren: 0, hijack: 0, disable: 0 }
  private firedCounts: TrafficSeqSnapshot = { horn: 0, siren: 0, hijack: 0, disable: 0 }

  private readCounters(wt: Float32Array): TrafficSeqSnapshot {
    return {
      horn: Math.round(wt[WT_SFX_TRAFFIC_HORN]),
      siren: Math.round(wt[WT_SFX_TRAFFIC_SIREN]),
      hijack: Math.round(wt[WT_SFX_TRAFFIC_HIJACK]),
      disable: Math.round(wt[WT_SFX_TRAFFIC_DISABLE]),
    }
  }

  private processCounter(key: keyof TrafficSeqSnapshot, nextVal: number, onAdvance: () => void): void {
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
    this.processCounter('horn', next.horn, () => this.playHorn())
    this.processCounter('siren', next.siren, () => this.playSiren())
    this.processCounter('hijack', next.hijack, () => this.playHijack())
    this.processCounter('disable', next.disable, () => this.playDisable())
  }

  recordRemoteEvent(kind: TrafficAudioEventKind): void {
    switch (kind) {
      case 'traffic_horn': this.firedCounts.horn++; this.playHorn(); break
      case 'traffic_siren': this.firedCounts.siren++; this.playSiren(); break
      case 'traffic_hijack': this.firedCounts.hijack++; this.playHijack(); break
      case 'traffic_disable': this.firedCounts.disable++; this.playDisable(); break
    }
  }

  playHorn(): void {
    // Classic dual-tone Miami cruiser horn.
    this.scheduleTone(0, 415, 412, 0.24, 'sawtooth', 0.055)
    this.scheduleTone(0, 523, 518, 0.24, 'triangle', 0.05)
    this.scheduleTone(0.28, 415, 412, 0.14, 'sawtooth', 0.04)
  }

  playSiren(): void {
    // VCPD patrol chirp / yelp.
    this.scheduleTone(0, 680, 1280, 0.26, 'sine', 0.065)
    this.scheduleTone(0.26, 1280, 720, 0.28, 'triangle', 0.055)
  }

  playHijack(): void {
    // Door slam + brief tire chirp.
    this.scheduleTone(0, 150, 42, 0.12, 'triangle', 0.16)
    this.scheduleNoise(0, 0.08, 'lowpass', 620, 0.14, 0.9)
    this.scheduleNoise(0.10, 0.26, 'bandpass', 1950, 0.075, 4.2)
  }

  playDisable(): void {
    // Metal crunch + radiator hiss.
    this.scheduleTone(0, 190, 48, 0.24, 'sawtooth', 0.15)
    this.scheduleNoise(0, 0.22, 'lowpass', 1100, 0.18, 0.8)
    this.scheduleNoise(0.08, 0.42, 'highpass', 3000, 0.07, 1.4)
  }

  getTelemetry(): TrafficAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: { ...this.firedCounts },
    }
  }
}
