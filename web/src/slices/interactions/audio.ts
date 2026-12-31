import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export type InteractionAudioEventKind =
  | 'pistol_shot'
  | 'rifle_shot'
  | 'melee_swing'
  | 'reload'
  | 'lock_tick'
  | 'door_breach'
  | 'pickup'

export interface InteractionAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    pistolShot: number
    rifleShot: number
    meleeSwing: number
    reload: number
    lockTick: number
    doorBreach: number
    pickup: number
  }
}

// World telemetry offsets emitted by sim/game/world/snapshot.blood
// (BASE_TELEMETRY_FLOATS = 24 subtracted):
// wt[23] = sfx_shot_pistol_seq (slot 47)
// wt[24] = sfx_shot_rifle_seq  (slot 48)
// wt[25] = sfx_melee_seq       (slot 49)
// wt[26] = sfx_reload_seq      (slot 50)
// wt[27] = sfx_lock_tick_seq   (slot 51)
// wt[28] = sfx_door_breach_seq (slot 52)
// wt[29] = sfx_pickup_seq      (slot 53)
const WT_MIN_LEN = 30
const WT_SFX_SHOT_PISTOL_SEQ = 23
const WT_SFX_SHOT_RIFLE_SEQ = 24
const WT_SFX_MELEE_SEQ = 25
const WT_SFX_RELOAD_SEQ = 26
const WT_SFX_LOCK_TICK_SEQ = 27
const WT_SFX_DOOR_BREACH_SEQ = 28
const WT_SFX_PICKUP_SEQ = 29

interface InteractionSeqSnapshot {
  pistolShot: number
  rifleShot: number
  meleeSwing: number
  reload: number
  lockTick: number
  doorBreach: number
  pickup: number
}

export class InteractionAudio extends AudioSynthBase {
  private last: InteractionSeqSnapshot = {
    pistolShot: 0,
    rifleShot: 0,
    meleeSwing: 0,
    reload: 0,
    lockTick: 0,
    doorBreach: 0,
    pickup: 0,
  }
  private firedCounts: InteractionSeqSnapshot = {
    pistolShot: 0,
    rifleShot: 0,
    meleeSwing: 0,
    reload: 0,
    lockTick: 0,
    doorBreach: 0,
    pickup: 0,
  }

  private readCounters(wt: Float32Array): InteractionSeqSnapshot {
    return {
      pistolShot: Math.round(wt[WT_SFX_SHOT_PISTOL_SEQ]),
      rifleShot: Math.round(wt[WT_SFX_SHOT_RIFLE_SEQ]),
      meleeSwing: Math.round(wt[WT_SFX_MELEE_SEQ]),
      reload: Math.round(wt[WT_SFX_RELOAD_SEQ]),
      lockTick: Math.round(wt[WT_SFX_LOCK_TICK_SEQ]),
      doorBreach: Math.round(wt[WT_SFX_DOOR_BREACH_SEQ]),
      pickup: Math.round(wt[WT_SFX_PICKUP_SEQ]),
    }
  }

  private processCounter(
    key: keyof InteractionSeqSnapshot,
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

    this.processCounter('pistolShot', next.pistolShot, () => this.playPistolShot())
    this.processCounter('rifleShot', next.rifleShot, () => this.playRifleShot())
    this.processCounter('meleeSwing', next.meleeSwing, () => this.playMeleeSwing())
    this.processCounter('reload', next.reload, () => this.playReload())
    this.processCounter('lockTick', next.lockTick, () => this.playLockTick())
    this.processCounter('doorBreach', next.doorBreach, () => this.playDoorBreach())
    this.processCounter('pickup', next.pickup, () => this.playPickup())
  }

  recordRemoteEvent(kind: InteractionAudioEventKind): void {
    switch (kind) {
      case 'pistol_shot':
        this.firedCounts.pistolShot++
        this.playPistolShot()
        break
      case 'rifle_shot':
        this.firedCounts.rifleShot++
        this.playRifleShot()
        break
      case 'melee_swing':
        this.firedCounts.meleeSwing++
        this.playMeleeSwing()
        break
      case 'reload':
        this.firedCounts.reload++
        this.playReload()
        break
      case 'lock_tick':
        this.firedCounts.lockTick++
        this.playLockTick()
        break
      case 'door_breach':
        this.firedCounts.doorBreach++
        this.playDoorBreach()
        break
      case 'pickup':
        this.firedCounts.pickup++
        this.playPickup()
        break
    }
  }

  playPistolShot(): void {
    // Tight supersonic snap + short body punch.
    this.scheduleNoise(0, 0.085, 'bandpass', 2100, 0.16, 1.2)
    this.scheduleNoise(0, 0.045, 'highpass', 3200, 0.11, 0.9)
    this.scheduleTone(0, 195, 52, 0.09, 'triangle', 0.14)
  }

  playRifleShot(): void {
    // Heavy rifle crack + low chest boom + subtle bolt click.
    this.scheduleNoise(0, 0.18, 'bandpass', 1450, 0.22, 0.85)
    this.scheduleNoise(0, 0.075, 'highpass', 2900, 0.15, 0.8)
    this.scheduleTone(0, 148, 36, 0.17, 'sawtooth', 0.16)
    this.scheduleNoise(0.095, 0.032, 'bandpass', 3800, 0.06, 4.2)
    this.scheduleTone(0.11, 980, 620, 0.028, 'square', 0.025)
  }

  playMeleeSwing(): void {
    // Fast crowbar air whoosh + subtle grip clink.
    this.scheduleNoise(0, 0.14, 'bandpass', 780, 0.095, 2.2)
    this.scheduleTone(0, 260, 95, 0.12, 'sine', 0.045)
  }

  playReload(): void {
    // Mag eject click, mag seat thud, slide rack clack.
    this.scheduleNoise(0, 0.03, 'bandpass', 2400, 0.07, 3.8)
    this.scheduleNoise(0.16, 0.04, 'bandpass', 1650, 0.085, 2.6)
    this.scheduleTone(0.16, 220, 110, 0.045, 'triangle', 0.055)
    this.scheduleNoise(0.32, 0.055, 'highpass', 2800, 0.095, 1.8)
    this.scheduleTone(0.34, 860, 420, 0.04, 'square', 0.035)
  }

  playLockTick(): void {
    // Crisp metallic tumbler pin click.
    this.scheduleNoise(0, 0.024, 'bandpass', 3600, 0.075, 5.0)
    this.scheduleTone(0, 1640, 1120, 0.032, 'triangle', 0.045)
  }

  playDoorBreach(): void {
    // Padlock shatter burst + metallic ring + heavy steel door clunk.
    this.scheduleNoise(0, 0.11, 'highpass', 2400, 0.18, 1.1)
    this.scheduleTone(0, 2100, 740, 0.12, 'triangle', 0.07)
    this.scheduleNoise(0.035, 0.08, 'bandpass', 4200, 0.11, 2.8)
    this.scheduleTone(0.065, 138, 34, 0.22, 'triangle', 0.19)
    this.scheduleNoise(0.065, 0.16, 'lowpass', 620, 0.14, 1.2)
  }

  playPickup(): void {
    // Crate latch release + rising vice chime.
    this.scheduleNoise(0, 0.036, 'bandpass', 2200, 0.075, 3.2)
    this.playChime(540, 810, 1180)
  }

  getTelemetry(): InteractionAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: {
        pistolShot: this.firedCounts.pistolShot,
        rifleShot: this.firedCounts.rifleShot,
        meleeSwing: this.firedCounts.meleeSwing,
        reload: this.firedCounts.reload,
        lockTick: this.firedCounts.lockTick,
        doorBreach: this.firedCounts.doorBreach,
        pickup: this.firedCounts.pickup,
      },
    }
  }
}
