import { AudioSynthBase } from '../../engine/audio-synth'
import type { SimTelemetry } from '../../engine/wasm'

export type CharacterAudioEventKind = 'footstep' | 'jump' | 'land' | 'car_door'

export interface CharacterAudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    footstep: number
    jump: number
    land: number
    carDoor: number
    carEnter: number
    carExit: number
  }
}

// World telemetry offsets emitted by sim/game/world/snapshot.blood:
// [0]=mode, [1]=anim, [2]=stamina, [3]=nearVehicle, [4]=grounded,
// [5]=crouching, [6]=footstepSeq, [7]=jumpSeq, [8]=landSeq, [9]=doorSeq,
// [10]=doorEnterSeq, [11]=doorExitSeq
const WT_MIN_LEN = 12
const WT_ANIM = 1
const WT_CROUCHING = 5
const WT_FOOTSTEP_SEQ = 6
const WT_JUMP_SEQ = 7
const WT_LAND_SEQ = 8
const WT_DOOR_ENTER_SEQ = 10
const WT_DOOR_EXIT_SEQ = 11

export class CharacterAudio extends AudioSynthBase {
  private lastFootstepSeq = 0
  private lastJumpSeq = 0
  private lastLandSeq = 0
  private lastDoorEnterSeq = 0
  private lastDoorExitSeq = 0
  private stepAlt = false
  private crouching = false
  private sprinting = false
  private firedCounts = {
    footstep: 0,
    jump: 0,
    land: 0,
    carDoor: 0,
    carEnter: 0,
    carExit: 0,
  }

  private readCounters(wt: Float32Array): {
    footstepSeq: number
    jumpSeq: number
    landSeq: number
    doorEnterSeq: number
    doorExitSeq: number
  } {
    return {
      footstepSeq: Math.round(wt[WT_FOOTSTEP_SEQ]),
      jumpSeq: Math.round(wt[WT_JUMP_SEQ]),
      landSeq: Math.round(wt[WT_LAND_SEQ]),
      doorEnterSeq: Math.round(wt[WT_DOOR_ENTER_SEQ]),
      doorExitSeq: Math.round(wt[WT_DOOR_EXIT_SEQ]),
    }
  }

  syncCounters(tel: SimTelemetry): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    const next = this.readCounters(wt)
    this.lastFootstepSeq = next.footstepSeq
    this.lastJumpSeq = next.jumpSeq
    this.lastLandSeq = next.landSeq
    this.lastDoorEnterSeq = next.doorEnterSeq
    this.lastDoorExitSeq = next.doorExitSeq
    this.crouching = wt[WT_CROUCHING] > 0.5
    this.sprinting = Math.round(wt[WT_ANIM]) === 3
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    const wt = tel.worldTelemetry
    if (!wt || wt.length < WT_MIN_LEN) return
    const next = this.readCounters(wt)
    this.crouching = wt[WT_CROUCHING] > 0.5
    this.sprinting = Math.round(wt[WT_ANIM]) === 3

    if (skipDiscreteEvents) {
      this.lastFootstepSeq = next.footstepSeq
      this.lastJumpSeq = next.jumpSeq
      this.lastLandSeq = next.landSeq
      this.lastDoorEnterSeq = next.doorEnterSeq
      this.lastDoorExitSeq = next.doorExitSeq
      return
    }

    if (next.footstepSeq > this.lastFootstepSeq) {
      this.firedCounts.footstep += next.footstepSeq - this.lastFootstepSeq
      this.lastFootstepSeq = next.footstepSeq
      this.playFootstep()
    } else if (next.footstepSeq < this.lastFootstepSeq) {
      this.lastFootstepSeq = next.footstepSeq
    }

    if (next.jumpSeq > this.lastJumpSeq) {
      this.firedCounts.jump += next.jumpSeq - this.lastJumpSeq
      this.lastJumpSeq = next.jumpSeq
      this.playJump()
    } else if (next.jumpSeq < this.lastJumpSeq) {
      this.lastJumpSeq = next.jumpSeq
    }

    if (next.landSeq > this.lastLandSeq) {
      this.firedCounts.land += next.landSeq - this.lastLandSeq
      this.lastLandSeq = next.landSeq
      this.playLand()
    } else if (next.landSeq < this.lastLandSeq) {
      this.lastLandSeq = next.landSeq
    }

    if (next.doorEnterSeq > this.lastDoorEnterSeq) {
      const d = next.doorEnterSeq - this.lastDoorEnterSeq
      this.firedCounts.carEnter += d
      this.firedCounts.carDoor += d
      this.lastDoorEnterSeq = next.doorEnterSeq
      this.playCarDoor(true)
    } else if (next.doorEnterSeq < this.lastDoorEnterSeq) {
      this.lastDoorEnterSeq = next.doorEnterSeq
    }

    if (next.doorExitSeq > this.lastDoorExitSeq) {
      const d = next.doorExitSeq - this.lastDoorExitSeq
      this.firedCounts.carExit += d
      this.firedCounts.carDoor += d
      this.lastDoorExitSeq = next.doorExitSeq
      this.playCarDoor(false)
    } else if (next.doorExitSeq < this.lastDoorExitSeq) {
      this.lastDoorExitSeq = next.doorExitSeq
    }
  }

  recordRemoteEvent(kind: CharacterAudioEventKind, entering = false): void {
    if (kind === 'footstep') {
      this.firedCounts.footstep++
      this.playFootstep()
    } else if (kind === 'jump') {
      this.firedCounts.jump++
      this.playJump()
    } else if (kind === 'land') {
      this.firedCounts.land++
      this.playLand()
    } else if (kind === 'car_door') {
      this.firedCounts.carDoor++
      if (entering) this.firedCounts.carEnter++
      else this.firedCounts.carExit++
      this.playCarDoor(entering)
    }
  }

  playFootstep(): void {
    this.stepAlt = !this.stepAlt
    const gainScale = this.crouching ? 0.52 : this.sprinting ? 1.22 : 1.0
    const noiseFreq = this.stepAlt ? 920 : 1140
    const thudStart = this.stepAlt ? 95 : 104
    this.playNoiseBurst(0.055, noiseFreq, 0.048 * gainScale, 1.9)
    this.playToneSweep(thudStart, 46, 0.065, 'sine', 0.055 * gainScale)
  }

  playJump(): void {
    this.playToneSweep(160, 420, 0.14, 'triangle', 0.055)
    this.playNoiseBurst(0.11, 1450, 0.042, 1.1)
  }

  playLand(): void {
    this.playToneSweep(120, 36, 0.14, 'sine', 0.14)
    this.playNoiseBurst(0.12, 520, 0.095, 1.4)
  }

  playCarDoor(entering = true): void {
    if (!this.ctx || this.isMuted() || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime

    // 1. Metallic latch click.
    this.playNoiseBurst(0.032, 2600, 0.065, 3.6)

    // 2. Resonant door slam scheduled 70 ms after latch click.
    const slamOsc = this.ctx.createOscillator()
    const slamGain = this.ctx.createGain()
    const slamStart = now + 0.07
    slamOsc.type = 'triangle'
    slamOsc.frequency.setValueAtTime(145, slamStart)
    slamOsc.frequency.exponentialRampToValueAtTime(42, slamStart + 0.16)
    slamGain.gain.setValueAtTime(0.16, slamStart)
    slamGain.gain.exponentialRampToValueAtTime(0.0001, slamStart + 0.17)
    slamOsc.connect(slamGain)
    slamGain.connect(this.ctx.destination)
    slamOsc.start(slamStart)
    slamOsc.stop(slamStart + 0.19)

    // 3. Engine starter purr ONLY when entering the vehicle (never on exit).
    if (!entering) return
    const purrOsc = this.ctx.createOscillator()
    const purrFilter = this.ctx.createBiquadFilter()
    const purrGain = this.ctx.createGain()
    const purrStart = now + 0.19
    purrOsc.type = 'sawtooth'
    purrOsc.frequency.setValueAtTime(62, purrStart)
    purrOsc.frequency.linearRampToValueAtTime(98, purrStart + 0.18)
    purrOsc.frequency.exponentialRampToValueAtTime(58, purrStart + 0.42)
    purrFilter.type = 'lowpass'
    purrFilter.frequency.value = 240
    purrGain.gain.setValueAtTime(0.0001, purrStart)
    purrGain.gain.linearRampToValueAtTime(0.042, purrStart + 0.05)
    purrGain.gain.exponentialRampToValueAtTime(0.0001, purrStart + 0.44)
    purrOsc.connect(purrFilter)
    purrFilter.connect(purrGain)
    purrGain.connect(this.ctx.destination)
    purrOsc.start(purrStart)
    purrOsc.stop(purrStart + 0.46)
  }

  getTelemetry(): CharacterAudioTelemetry {
    return {
      unlocked: this.isUnlocked(),
      muted: this.isMuted(),
      firedCounts: {
        footstep: this.firedCounts.footstep,
        jump: this.firedCounts.jump,
        land: this.firedCounts.land,
        carDoor: this.firedCounts.carDoor,
        carEnter: this.firedCounts.carEnter,
        carExit: this.firedCounts.carExit,
      },
    }
  }
}
