import type { SimTelemetry } from './wasm'

export type AudioEventKind =
  | 'shot'
  | 'crash'
  | 'spark'
  | 'lamp_repair'
  | 'lamp_damage'
  | 'lamp_break'
  | 'hydrant_repair'
  | 'bench_break'
  | 'bench_repair'
  | 'curb_scrape'
  | 'water'

export interface AudioTelemetry {
  unlocked: boolean
  muted: boolean
  firedCounts: {
    shot: number
    crash: number
    spark: number
    lampRepair: number
    lampDamage: number
    lampBreak: number
    hydrantRepair: number
    benchBreak: number
    benchRepair: number
    curbScrape: number
    water: number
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

  private lastCrashSeq = 0
  private lastShotSeq = 0
  private lastSparkSeq = 0
  private lastRepairSeq = 0
  private lastHydrantRepairSeq = 0
  private lastBenchRepairSeq = 0
  private lastLampDamageSeq = 0
  private lastLampBreakSeq = 0
  private lastBenchBreakSeq = 0
  private lastCurbScrapeSeq = 0
  private lastWaterSeq = 0

  private firedCounts = {
    shot: 0,
    crash: 0,
    spark: 0,
    lampRepair: 0,
    lampDamage: 0,
    lampBreak: 0,
    hydrantRepair: 0,
    benchBreak: 0,
    benchRepair: 0,
    curbScrape: 0,
    water: 0,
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
    this.lastCrashSeq = tel.sfx.crashSeq
    this.lastShotSeq = tel.sfx.shotSeq
    this.lastSparkSeq = tel.sfx.sparkSeq
    this.lastRepairSeq = tel.sfx.repairSeq
    this.lastHydrantRepairSeq = tel.sfx.hydrantRepairSeq
    this.lastBenchRepairSeq = tel.sfx.benchRepairSeq
    this.lastLampDamageSeq = tel.sfx.lampDamageSeq
    this.lastLampBreakSeq = tel.sfx.lampBreakSeq
    this.lastBenchBreakSeq = tel.sfx.benchBreakSeq
    this.lastCurbScrapeSeq = tel.sfx.curbScrapeSeq
    this.lastWaterSeq = tel.sfx.waterSeq
  }

  updateFromTelemetry(tel: SimTelemetry, skipDiscreteEvents = false): void {
    if (skipDiscreteEvents) {
      this.syncCounters(tel)
    } else {
      if (tel.sfx.shotSeq > this.lastShotSeq) {
        this.firedCounts.shot += tel.sfx.shotSeq - this.lastShotSeq
        this.lastShotSeq = tel.sfx.shotSeq
        this.playShot()
      } else if (tel.sfx.shotSeq < this.lastShotSeq) this.lastShotSeq = tel.sfx.shotSeq

      if (tel.sfx.crashSeq > this.lastCrashSeq) {
        this.firedCounts.crash += tel.sfx.crashSeq - this.lastCrashSeq
        this.lastCrashSeq = tel.sfx.crashSeq
        this.playCrash()
      } else if (tel.sfx.crashSeq < this.lastCrashSeq) this.lastCrashSeq = tel.sfx.crashSeq

      if (tel.sfx.sparkSeq > this.lastSparkSeq) {
        this.firedCounts.spark += tel.sfx.sparkSeq - this.lastSparkSeq
        this.lastSparkSeq = tel.sfx.sparkSeq
        this.playSpark()
      } else if (tel.sfx.sparkSeq < this.lastSparkSeq) this.lastSparkSeq = tel.sfx.sparkSeq

      if (tel.sfx.lampDamageSeq > this.lastLampDamageSeq) {
        this.firedCounts.lampDamage += tel.sfx.lampDamageSeq - this.lastLampDamageSeq
        this.lastLampDamageSeq = tel.sfx.lampDamageSeq
        this.playLampDamage()
      } else if (tel.sfx.lampDamageSeq < this.lastLampDamageSeq) this.lastLampDamageSeq = tel.sfx.lampDamageSeq

      if (tel.sfx.lampBreakSeq > this.lastLampBreakSeq) {
        this.firedCounts.lampBreak += tel.sfx.lampBreakSeq - this.lastLampBreakSeq
        this.lastLampBreakSeq = tel.sfx.lampBreakSeq
        this.playCrash()
      } else if (tel.sfx.lampBreakSeq < this.lastLampBreakSeq) this.lastLampBreakSeq = tel.sfx.lampBreakSeq

      if (tel.sfx.benchBreakSeq > this.lastBenchBreakSeq) {
        this.firedCounts.benchBreak += tel.sfx.benchBreakSeq - this.lastBenchBreakSeq
        this.lastBenchBreakSeq = tel.sfx.benchBreakSeq
        this.playWoodBreak()
      } else if (tel.sfx.benchBreakSeq < this.lastBenchBreakSeq) this.lastBenchBreakSeq = tel.sfx.benchBreakSeq

      if (tel.sfx.curbScrapeSeq > this.lastCurbScrapeSeq) {
        this.firedCounts.curbScrape += tel.sfx.curbScrapeSeq - this.lastCurbScrapeSeq
        this.lastCurbScrapeSeq = tel.sfx.curbScrapeSeq
        this.playCurbScrape()
      } else if (tel.sfx.curbScrapeSeq < this.lastCurbScrapeSeq) this.lastCurbScrapeSeq = tel.sfx.curbScrapeSeq

      if (tel.sfx.repairSeq > this.lastRepairSeq) {
        this.firedCounts.lampRepair += tel.sfx.repairSeq - this.lastRepairSeq
        this.lastRepairSeq = tel.sfx.repairSeq
        this.playLampRepair()
      } else if (tel.sfx.repairSeq < this.lastRepairSeq) this.lastRepairSeq = tel.sfx.repairSeq

      if (tel.sfx.hydrantRepairSeq > this.lastHydrantRepairSeq) {
        this.firedCounts.hydrantRepair += tel.sfx.hydrantRepairSeq - this.lastHydrantRepairSeq
        this.lastHydrantRepairSeq = tel.sfx.hydrantRepairSeq
        this.playHydrantRepair()
      } else if (tel.sfx.hydrantRepairSeq < this.lastHydrantRepairSeq) this.lastHydrantRepairSeq = tel.sfx.hydrantRepairSeq

      if (tel.sfx.benchRepairSeq > this.lastBenchRepairSeq) {
        this.firedCounts.benchRepair += tel.sfx.benchRepairSeq - this.lastBenchRepairSeq
        this.lastBenchRepairSeq = tel.sfx.benchRepairSeq
        this.playBenchRepair()
      } else if (tel.sfx.benchRepairSeq < this.lastBenchRepairSeq) this.lastBenchRepairSeq = tel.sfx.benchRepairSeq

      if (tel.sfx.waterSeq > this.lastWaterSeq) {
        this.firedCounts.water += tel.sfx.waterSeq - this.lastWaterSeq
        this.lastWaterSeq = tel.sfx.waterSeq
        this.playWater()
      } else if (tel.sfx.waterSeq < this.lastWaterSeq) this.lastWaterSeq = tel.sfx.waterSeq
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
    if (kind === 'shot') { this.firedCounts.shot++; this.playShot() }
    else if (kind === 'crash') { this.firedCounts.crash++; this.playCrash() }
    else if (kind === 'spark') { this.firedCounts.spark++; this.playSpark() }
    else if (kind === 'lamp_damage') { this.firedCounts.lampDamage++; this.playLampDamage() }
    else if (kind === 'lamp_break') { this.firedCounts.lampBreak++; this.playCrash() }
    else if (kind === 'bench_break') { this.firedCounts.benchBreak++; this.playWoodBreak() }
    else if (kind === 'curb_scrape') { this.firedCounts.curbScrape++; this.playCurbScrape() }
    else if (kind === 'lamp_repair') { this.firedCounts.lampRepair++; this.playLampRepair() }
    else if (kind === 'hydrant_repair') { this.firedCounts.hydrantRepair++; this.playHydrantRepair() }
    else if (kind === 'bench_repair') { this.firedCounts.benchRepair++; this.playBenchRepair() }
    else if (kind === 'water') { this.firedCounts.water++; this.playWater() }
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

  playShot(): void { this.playNoise(0.09, 1800, 0.16); this.playTone(210, 58, 0.11, 'triangle', 0.14) }
  playCrash(): void { this.playNoise(0.24, 520, 0.22); this.playTone(140, 38, 0.26, 'sawtooth', 0.18) }
  playSpark(): void { this.playNoise(0.18, 4200, 0.11); this.playTone(1650, 420, 0.12, 'square', 0.04) }
  playLampDamage(): void { this.playNoise(0.11, 3100, 0.09); this.playTone(920, 540, 0.15, 'triangle', 0.07) }
  playLampRepair(): void { this.playTone(520, 1040, 0.26, 'sine', 0.08); this.playTone(1040, 1560, 0.20, 'triangle', 0.03) }
  playHydrantRepair(): void { this.playNoise(0.18, 1200, 0.07); this.playTone(180, 95, 0.14, 'triangle', 0.09) }
  playBenchRepair(): void { this.playNoise(0.09, 680, 0.08); this.playTone(280, 440, 0.16, 'triangle', 0.07) }
  playCurbScrape(): void { this.playNoise(0.22, 2400, 0.12); this.playTone(320, 210, 0.16, 'sawtooth', 0.05) }
  playWoodBreak(): void { this.playNoise(0.14, 980, 0.16); this.playTone(170, 62, 0.14, 'triangle', 0.11) }
  playWater(): void { this.playNoise(0.32, 950, 0.12) }

  getTelemetry(): AudioTelemetry {
    return { unlocked: Boolean(this.ctx && this.ctx.state === 'running'), muted: this.muted, firedCounts: { ...this.firedCounts } }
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
