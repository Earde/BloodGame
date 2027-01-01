import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export const WT_SKYLINE_BROKEN_LIGHTS = 48
export const WT_SKYLINE_ATM_CD = 49
export const WT_SKYLINE_ATM_HACKS = 50
export const WT_SFX_BILLBOARD_SHATTER = 51
export const WT_SFX_ATM_HACK = 52
export const WT_SFX_SKYLINE_REPAIR = 53
export const WT_SHOP_DOOR_OPEN = 70
export const WT_SHOP_REGISTER_CD = 71
export const WT_SHOP_JUKEBOX_ON = 72
export const WT_SHOP_MARQUEE_BROKEN = 73
export const WT_SFX_SHOP_DOOR = 74
export const WT_SFX_SHOP_REGISTER = 75
export const WT_SFX_SHOP_JUKEBOX = 76
export const WT_SFX_SHOP_MARQUEE = 77

const WT_MIN_LEN = 78
const SHOP_DOOR_POS: readonly [number, number] = [-30.31, 10.5]
const SHOP_REG_POS: readonly [number, number] = [-35.63, 11.85]
const SHOP_JUKE_POS: readonly [number, number] = [-35.20, 6.05]
const SHOP_MARQUEE_POS: readonly [number, number] = [-30.13, 10.5]
// 16-step Vice Coast surf-organ/guitar riff (MIDI Hz, 0 = rest).
const SURF_MELODY_HZ = [330, 330, 392, 0, 494, 494, 523, 494, 392, 0, 330, 392, 294, 0, 330, 0]
const SURF_BASS_HZ = [110, 0, 110, 0, 147, 0, 147, 0, 131, 0, 131, 0, 123, 0, 110, 0]

export type SkylineAudioEventKind =
  | 'billboard_shatter'
  | 'atm_hack'
  | 'skyline_repair'
  | 'shop_door'
  | 'shop_register'
  | 'shop_jukebox_on'
  | 'shop_jukebox_off'
  | 'shop_marquee'

export interface SkylineAudioTelemetry {
  unlocked: boolean
  muted: boolean
  lastPan: number
  lastDistGain: number
  jukeLoopActive: boolean
  jukeLoopSteps: number
  firedCounts: {
    billboardShatter: number
    atmHack: number
    skylineRepair: number
    shopDoor: number
    shopRegister: number
    shopJukebox: number
    shopMarquee: number
  }
}

interface SkylineSeqSnapshot {
  billboardShatter: number
  atmHack: number
  skylineRepair: number
  shopDoor: number
  shopRegister: number
  shopJukebox: number
  shopMarquee: number
}

const ZERO_SEQ = (): SkylineSeqSnapshot => ({
  billboardShatter: 0, atmHack: 0, skylineRepair: 0,
  shopDoor: 0, shopRegister: 0, shopJukebox: 0, shopMarquee: 0,
})

export class SkylineAudio extends AudioSynthBase {
  private last: SkylineSeqSnapshot = ZERO_SEQ()
  private firedCounts: SkylineSeqSnapshot = ZERO_SEQ()
  private listenerX = 0
  private listenerZ = 0
  private rightX = 1
  private rightZ = 0
  private lastPan = 0
  private lastDistGain = 1
  private jukeLoopId: number | null = null
  private jukeStep = 0
  private jukeLoopSteps = 0

  setListener(camX: number, camZ: number, rightX: number, rightZ: number): void {
    const len = Math.hypot(rightX, rightZ) || 1
    this.listenerX = camX; this.listenerZ = camZ
    this.rightX = rightX / len; this.rightZ = rightZ / len
  }

  private spatialParams(ex: number, ez: number): { gain: number; pan: number } {
    const dx = ex - this.listenerX, dz = ez - this.listenerZ
    const dist = Math.hypot(dx, dz)
    const fade = Math.max(0, 1.0 - dist / 52)
    const gain = fade <= 0 ? 0 : Math.min(1.0, fade / (1.0 + dist * 0.065))
    const pan = Math.max(-0.85, Math.min(0.85, (dx * this.rightX + dz * this.rightZ) / Math.max(2.2, dist)))
    this.lastPan = pan; this.lastDistGain = gain
    return { gain, pan }
  }

  private startJukeboxLoop(): void {
    if (this.jukeLoopId !== null || typeof window === 'undefined') return
    this.jukeStep = 0
    this.jukeLoopId = window.setInterval(() => {
      if (this.isMuted()) return
      const idx = this.jukeStep++ % SURF_MELODY_HZ.length
      this.jukeLoopSteps++
      const sp = this.spatialParams(SHOP_JUKE_POS[0], SHOP_JUKE_POS[1])
      if (sp.gain <= 0.01) return
      const mel = SURF_MELODY_HZ[idx], bass = SURF_BASS_HZ[idx]
      if (mel > 0) this.scheduleTone(0, mel, mel * 0.996, 0.14, 'triangle', 0.045 * sp.gain, sp.pan)
      if (bass > 0) this.scheduleTone(0, bass, bass, 0.15, 'sawtooth', 0.032 * sp.gain, sp.pan)
    }, 160)
  }

  private stopJukeboxLoop(): void {
    if (this.jukeLoopId !== null) {
      window.clearInterval(this.jukeLoopId)
      this.jukeLoopId = null
    }
  }

  override setMuted(next: boolean): void {
    super.setMuted(next)
    if (next) this.stopJukeboxLoop()
  }

  override dispose(): void {
    this.stopJukeboxLoop()
    super.dispose()
  }

  private readCounters(wt: Float32Array): SkylineSeqSnapshot {
    return {
      billboardShatter: Math.round(wt[WT_SFX_BILLBOARD_SHATTER]),
      atmHack: Math.round(wt[WT_SFX_ATM_HACK]),
      skylineRepair: Math.round(wt[WT_SFX_SKYLINE_REPAIR]),
      shopDoor: Math.round(wt[WT_SFX_SHOP_DOOR]),
      shopRegister: Math.round(wt[WT_SFX_SHOP_REGISTER]),
      shopJukebox: Math.round(wt[WT_SFX_SHOP_JUKEBOX]),
      shopMarquee: Math.round(wt[WT_SFX_SHOP_MARQUEE]),
    }
  }

  private processCounter(key: keyof SkylineSeqSnapshot, nextVal: number, onAdvance: () => void): void {
    this.advanceSeqCounter(this.last, this.firedCounts, key, nextVal, onAdvance)
  }

  syncCounters(tel: SimTelemetry): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    this.last = this.readCounters(wt)
    if ((wt[WT_SHOP_JUKEBOX_ON] ?? 0) > 0.5 && !this.isMuted()) this.startJukeboxLoop()
    else this.stopJukeboxLoop()
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    const next = this.readCounters(wt)
    const jukeOn = (wt[WT_SHOP_JUKEBOX_ON] ?? 0) > 0.5
    const doorOpen = (wt[WT_SHOP_DOOR_OPEN] ?? 0) > 0.5
    if (jukeOn && !this.isMuted()) this.startJukeboxLoop()
    else this.stopJukeboxLoop()
    if (skipDiscreteEvents) {
      this.last = next
      return
    }
    this.processCounter('billboardShatter', next.billboardShatter, () => this.playBillboardShatter())
    this.processCounter('atmHack', next.atmHack, () => this.playAtmHack())
    this.processCounter('skylineRepair', next.skylineRepair, () => this.playSkylineRepair())
    this.processCounter('shopDoor', next.shopDoor, () => this.playShopDoor(doorOpen))
    this.processCounter('shopRegister', next.shopRegister, () => this.playShopRegister())
    this.processCounter('shopJukebox', next.shopJukebox, () => this.playShopJukeboxToggle(jukeOn))
    this.processCounter('shopMarquee', next.shopMarquee, () => this.playShopMarqueeShatter())
  }

  recordRemoteEvent(kind: SkylineAudioEventKind): void {
    switch (kind) {
      case 'billboard_shatter': this.firedCounts.billboardShatter++; this.playBillboardShatter(); break
      case 'atm_hack': this.firedCounts.atmHack++; this.playAtmHack(); break
      case 'skyline_repair': this.firedCounts.skylineRepair++; this.playSkylineRepair(); break
      case 'shop_door': this.firedCounts.shopDoor++; this.playShopDoor(true); break
      case 'shop_register': this.firedCounts.shopRegister++; this.playShopRegister(); break
      case 'shop_jukebox_on': this.firedCounts.shopJukebox++; this.playShopJukeboxToggle(true); if (!this.isMuted()) this.startJukeboxLoop(); break
      case 'shop_jukebox_off': this.firedCounts.shopJukebox++; this.playShopJukeboxToggle(false); this.stopJukeboxLoop(); break
      case 'shop_marquee': this.firedCounts.shopMarquee++; this.playShopMarqueeShatter(); break
    }
  }

  playBillboardShatter(): void {
    this.scheduleTone(0, 260, 58, 0.14, 'sawtooth', 0.16)
    this.scheduleNoise(0, 0.12, 'bandpass', 1800, 0.18, 2.2)
    this.scheduleNoise(0.03, 0.38, 'highpass', 3600, 0.15, 1.1)
    this.scheduleTone(0.05, 3120, 2480, 0.12, 'triangle', 0.05)
    this.scheduleTone(0.11, 2740, 1980, 0.16, 'sine', 0.04)
  }

  playAtmHack(): void {
    this.scheduleTone(0, 980, 980, 0.05, 'square', 0.05)
    this.scheduleTone(0.07, 1320, 1320, 0.05, 'square', 0.05)
    this.scheduleTone(0.14, 1560, 1560, 0.06, 'square', 0.05)
    this.scheduleNoise(0.22, 0.14, 'bandpass', 2400, 0.06, 1.8)
    this.scheduleTone(0.26, 880, 880, 0.20, 'sine', 0.09)
    this.scheduleTone(0.35, 1318, 1318, 0.30, 'triangle', 0.08)
  }

  playSkylineRepair(): void {
    const sp = this.spatialParams(SHOP_MARQUEE_POS[0], SHOP_MARQUEE_POS[1])
    const g = Math.max(0.25, sp.gain)
    this.scheduleTone(0, 140, 280, 0.38, 'sine', 0.05 * g, sp.pan)
    this.scheduleTone(0.06, 280, 420, 0.32, 'triangle', 0.03 * g, sp.pan)
  }

  playShopDoor(opening = true): void {
    const sp = this.spatialParams(SHOP_DOOR_POS[0], SHOP_DOOR_POS[1])
    if (sp.gain <= 0.005) return
    if (opening) {
      this.scheduleTone(0, 1046, 1042, 0.28, 'sine', 0.08 * sp.gain, sp.pan)
      this.scheduleTone(0.09, 1318, 1312, 0.34, 'triangle', 0.07 * sp.gain, sp.pan)
    } else {
      // Soft damped wooden/brass latch thud on close.
      this.scheduleTone(0, 190, 82, 0.14, 'triangle', 0.09 * sp.gain, sp.pan)
      this.scheduleTone(0.05, 1046, 980, 0.10, 'sine', 0.03 * sp.gain, sp.pan)
    }
  }

  playShopRegister(): void {
    const sp = this.spatialParams(SHOP_REG_POS[0], SHOP_REG_POS[1])
    if (sp.gain <= 0.005) return
    this.scheduleNoise(0, 0.09, 'bandpass', 2100, 0.12 * sp.gain, 2.0, sp.pan)
    this.scheduleTone(0.06, 1760, 1750, 0.26, 'sine', 0.10 * sp.gain, sp.pan)
    this.scheduleTone(0.12, 2349, 2340, 0.38, 'triangle', 0.09 * sp.gain, sp.pan)
  }

  playShopJukeboxToggle(on: boolean): void {
    const sp = this.spatialParams(SHOP_JUKE_POS[0], SHOP_JUKE_POS[1])
    if (sp.gain <= 0.005) return
    if (on) {
      this.scheduleTone(0.00, 329, 329, 0.11, 'sawtooth', 0.06 * sp.gain, sp.pan)
      this.scheduleTone(0.11, 392, 392, 0.11, 'sawtooth', 0.06 * sp.gain, sp.pan)
      this.scheduleTone(0.22, 493, 493, 0.11, 'sawtooth', 0.06 * sp.gain, sp.pan)
      this.scheduleTone(0.33, 659, 648, 0.28, 'triangle', 0.08 * sp.gain, sp.pan)
    } else {
      this.scheduleTone(0.0, 440, 110, 0.32, 'sawtooth', 0.06 * sp.gain, sp.pan)
    }
  }

  playShopMarqueeShatter(): void {
    const sp = this.spatialParams(SHOP_MARQUEE_POS[0], SHOP_MARQUEE_POS[1])
    if (sp.gain <= 0.005) return
    this.scheduleTone(0, 320, 62, 0.16, 'sawtooth', 0.14 * sp.gain, sp.pan)
    this.scheduleNoise(0, 0.14, 'bandpass', 2400, 0.16 * sp.gain, 2.4, sp.pan)
    this.scheduleNoise(0.04, 0.34, 'highpass', 3800, 0.13 * sp.gain, 1.2, sp.pan)
    // Descending high-frequency glass-tube tinkle shards.
    this.scheduleTone(0.05, 3120, 2480, 0.12, 'triangle', 0.05 * sp.gain, sp.pan)
    this.scheduleTone(0.11, 2740, 1980, 0.16, 'sine', 0.04 * sp.gain, sp.pan)
  }

  getTelemetry(): SkylineAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      lastPan: this.lastPan,
      lastDistGain: this.lastDistGain,
      jukeLoopActive: this.jukeLoopId !== null,
      jukeLoopSteps: this.jukeLoopSteps,
      firedCounts: { ...this.firedCounts },
    }
  }
}
