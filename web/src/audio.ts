import type { SimTelemetry } from './wasm'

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

export class AudioEngine {
  private ctx: AudioContext | null = null
  private engineOsc: OscillatorNode | null = null
  private engineGain: GainNode | null = null
  private skidSrc: AudioBufferSourceNode | null = null
  private skidGain: GainNode | null = null
  private muted = false

  private lastWallBumpSeq = 0
  private lastResetSeq = 0

  private firedCounts = {
    wallBump: 0,
    reset: 0,
    tireSlipFrames: 0,
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
      return
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    try {
      this.ctx = new Ctor()
      const osc = this.ctx.createOscillator()
      const filter = this.ctx.createBiquadFilter()
      const gain = this.ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.value = 55
      filter.type = 'lowpass'
      filter.frequency.value = 260
      gain.gain.value = 0.0
      osc.connect(filter)
      filter.connect(gain)
      gain.connect(this.ctx.destination)
      osc.start()
      this.engineOsc = osc
      this.engineGain = gain

      const skidBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate)
      const sd = skidBuf.getChannelData(0)
      for (let i = 0; i < sd.length; i++) sd[i] = Math.random() * 2 - 1
      const skidSrc = this.ctx.createBufferSource()
      skidSrc.buffer = skidBuf
      skidSrc.loop = true
      const skidFilter = this.ctx.createBiquadFilter()
      skidFilter.type = 'bandpass'
      skidFilter.frequency.value = 1350
      skidFilter.Q.value = 3.2
      const skidGain = this.ctx.createGain()
      skidGain.gain.value = 0.0
      skidSrc.connect(skidFilter)
      skidFilter.connect(skidGain)
      skidGain.connect(this.ctx.destination)
      skidSrc.start()
      this.skidSrc = skidSrc
      this.skidGain = skidGain
    } catch {
      this.ctx = null
    }
  }

  setMuted(next: boolean): void {
    this.muted = next
    if (this.ctx && next) {
      this.engineGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04)
      this.skidGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04)
    }
  }

  isMuted(): boolean {
    return this.muted
  }

  syncCounters(tel: SimTelemetry): void {
    this.lastWallBumpSeq = tel.sfx.wallBumpSeq
    this.lastResetSeq = tel.sfx.resetSeq
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    if (skipDiscreteEvents) {
      this.syncCounters(tel)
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

    if (tel.fx.tireSlip > 0.35) this.firedCounts.tireSlipFrames++

    if (this.ctx && this.engineOsc && this.engineGain && !this.muted && this.ctx.state === 'running') {
      const now = this.ctx.currentTime
      this.engineOsc.frequency.setTargetAtTime(46 + tel.fx.engineRpm * 145, now, 0.05)
      this.engineGain.gain.setTargetAtTime(0.018 + tel.fx.engineRpm * 0.032, now, 0.06)
      if (this.skidGain) {
        const slipTarget = tel.fx.tireSlip > 0.35 ? Math.min(0.08, (tel.fx.tireSlip - 0.35) * 0.14) : 0.0
        this.skidGain.gain.setTargetAtTime(slipTarget, now, 0.04)
      }
    }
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

  private playTone(freqStart: number, freqEnd: number, duration: number, type: OscillatorType, gainPeak: number): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freqStart, now)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration)
    g.gain.setValueAtTime(gainPeak, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(g)
    g.connect(this.ctx.destination)
    osc.start(now)
    osc.stop(now + duration + 0.02)
  }

  private playNoise(duration: number, filterFreq: number, gainPeak: number): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return
    const sampleCount = Math.max(1, Math.floor(this.ctx.sampleRate * duration))
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < sampleCount; i++) data[i] = Math.random() * 2 - 1
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = filterFreq
    filter.Q.value = 1.6
    const g = this.ctx.createGain()
    const now = this.ctx.currentTime
    g.gain.setValueAtTime(gainPeak, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    src.connect(filter)
    filter.connect(g)
    g.connect(this.ctx.destination)
    src.start(now)
    src.stop(now + duration + 0.02)
  }

  playWallBump(): void {
    this.playNoise(0.20, 620, 0.20)
    this.playTone(135, 38, 0.22, 'sawtooth', 0.16)
  }

  playResetChime(): void {
    this.playTone(520, 780, 0.18, 'sine', 0.07)
    this.playTone(780, 1040, 0.16, 'triangle', 0.04)
  }

  getTelemetry(): AudioTelemetry {
    return {
      unlocked: Boolean(this.ctx && this.ctx.state === 'running'),
      muted: this.muted,
      firedCounts: { ...this.firedCounts },
    }
  }

  dispose(): void {
    try { this.engineOsc?.stop() } catch { /* noop */ }
    try { this.skidSrc?.stop() } catch { /* noop */ }
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.engineOsc = null
    this.engineGain = null
    this.skidSrc = null
    this.skidGain = null
  }
}
